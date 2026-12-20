from collections.abc import Generator
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlparse
import uuid

from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient
import jwt
import pytest
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import Settings, engine, get_db, get_settings
from app.main import app
from app.models import AuthSession, User
from app.services.auth_service import (
    AccountLinkingConflictError,
    get_or_create_google_user,
)
from app.services.google_oauth import (
    GoogleUnverifiedEmailError,
    GoogleUserInfo,
    verify_google_id_token,
)
from app.services.security import (
    create_oauth_state_token,
    decode_access_token,
    hash_refresh_token,
)

TEST_JWT_SECRET = "test-jwt-secret-key-at-least-32-characters-long"
TEST_GOOGLE_CLIENT_ID = "test-google-client-id.apps.googleusercontent.com"
TEST_GOOGLE_CLIENT_SECRET = "test-google-client-secret"
FRONTEND_ORIGIN = "http://localhost:5173"
CSRF_HEADERS = {"Origin": FRONTEND_ORIGIN}

_TEST_RSA_PRIVATE_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
_TEST_RSA_PUBLIC_KEY = _TEST_RSA_PRIVATE_KEY.public_key()
_OTHER_RSA_PRIVATE_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


def _make_test_settings(
    *,
    google_client_id: str | None = TEST_GOOGLE_CLIENT_ID,
    google_client_secret: str | None = TEST_GOOGLE_CLIENT_SECRET,
    jwt_secret_key: str | None = TEST_JWT_SECRET,
) -> Settings:
    return Settings(
        _env_file=None,
        postgres_password="local_dev_password",
        google_client_id=google_client_id,
        google_client_secret=google_client_secret,
        google_redirect_uri="http://localhost:8000/auth/google/callback",
        jwt_secret_key=jwt_secret_key,
        access_token_expire_minutes=15,
        refresh_token_expire_days=7,
        frontend_url=FRONTEND_ORIGIN,
        frontend_auth_redirect_path="/dashboard",
        cookie_secure=False,
        cookie_samesite="lax",
    )


def _build_google_id_token(
    *,
    sub: str = "google-sub-12345",
    email: str = "developer@example.com",
    email_verified: bool = True,
    name: str = "Dev User",
    picture: str = "https://example.com/avatar.png",
    nonce: str,
    aud: str = TEST_GOOGLE_CLIENT_ID,
    iss: str = "https://accounts.google.com",
    expires_delta: timedelta = timedelta(minutes=5),
    signing_key=_TEST_RSA_PRIVATE_KEY,
) -> str:
    now = datetime.now(UTC)
    payload = {
        "sub": sub,
        "email": email,
        "email_verified": email_verified,
        "name": name,
        "picture": picture,
        "nonce": nonce,
        "aud": aud,
        "iss": iss,
        "iat": now,
        "exp": now + expires_delta,
    }
    return jwt.encode(
        payload,
        signing_key,
        algorithm="RS256",
        headers={"kid": "test-google-key-1"},
    )


@pytest.fixture()
def db_session() -> Generator[Session, None, None]:
    connection = engine.connect()
    transaction = connection.begin()
    session = Session(bind=connection, join_transaction_mode="create_savepoint")
    try:
        yield session
    finally:
        session.close()
        transaction.rollback()
        connection.close()


@pytest.fixture()
def test_settings() -> Settings:
    return _make_test_settings()


@pytest.fixture()
def client(
    db_session: Session,
    test_settings: Settings,
) -> Generator[TestClient, None, None]:
    def override_get_db() -> Generator[Session, None, None]:
        yield db_session

    def override_get_settings() -> Settings:
        return test_settings

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_settings] = override_get_settings
    try:
        with TestClient(app) as test_client:
            yield test_client
    finally:
        app.dependency_overrides.clear()


def _initiate_google_login(client: TestClient) -> tuple[str, str]:
    response = client.get("/auth/google/login", follow_redirects=False)
    assert response.status_code == 302
    location = response.headers["location"]
    parsed = urlparse(location)
    query = parse_qs(parsed.query)
    return query["state"][0], query["nonce"][0]


def _mock_google_exchange(
    monkeypatch: pytest.MonkeyPatch,
    *,
    id_token_factory,
) -> None:
    def fake_exchange(*, code: str, code_verifier: str, settings: Settings) -> dict[str, str]:
        assert code
        assert code_verifier
        return {"id_token": id_token_factory(), "access_token": "google-access-token"}

    monkeypatch.setattr("app.services.google_oauth.exchange_code_for_tokens", fake_exchange)
    monkeypatch.setattr(
        "app.services.google_oauth.get_google_signing_key",
        lambda _id_token: _TEST_RSA_PUBLIC_KEY,
    )


def _complete_google_login(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    *,
    sub: str = "google-session-user",
    email: str = "sessionuser@example.com",
    name: str = "Session User",
) -> str:
    state, nonce = _initiate_google_login(client)
    _mock_google_exchange(
        monkeypatch,
        id_token_factory=lambda: _build_google_id_token(
            sub=sub,
            email=email,
            name=name,
            nonce=nonce,
        ),
    )
    response = client.get(
        f"/auth/google/callback?code=code-{sub}&state={state}",
        follow_redirects=False,
    )
    assert response.status_code == 302
    refresh_cookie = client.cookies.get("refresh_token")
    assert refresh_cookie is not None
    return refresh_cookie


def test_settings_rejects_insecure_samesite_none_and_invalid_jwt_alg() -> None:
    with pytest.raises(ValidationError, match="COOKIE_SECURE"):
        Settings(
            _env_file=None,
            postgres_password="local_dev_password",
            cookie_samesite="none",
            cookie_secure=False,
        )

    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,
            postgres_password="local_dev_password",
            jwt_algorithm="none",  # type: ignore[arg-type]
        )


def test_missing_jwt_secret_not_masked_as_invalid_token(db_session: Session) -> None:
    no_secret_settings = _make_test_settings(jwt_secret_key=None)

    with pytest.raises(ValueError, match="JWT_SECRET_KEY"):
        decode_access_token("not.a.token", no_secret_settings)

    user = User(name="NoSecret", email="nosecret@example.com", google_id="google-nosecret")
    db_session.add(user)
    db_session.flush()
    active_session = AuthSession(
        user_id=user.id,
        family_id=uuid.uuid4(),
        refresh_token_hash=hash_refresh_token("valid-session-token"),
        expires_at=datetime.now(UTC) + timedelta(days=1),
    )
    db_session.add(active_session)
    db_session.flush()

    app.dependency_overrides[get_db] = lambda: db_session
    app.dependency_overrides[get_settings] = lambda: no_secret_settings
    try:
        with TestClient(app) as local_client:
            login_res = local_client.get("/auth/google/login", follow_redirects=False)
            assert login_res.status_code == 503

            me_res = local_client.get(
                "/auth/me",
                headers={"Authorization": "Bearer any.jwt.token"},
            )
            assert me_res.status_code == 503

            local_client.cookies.set("refresh_token", "valid-session-token")
            refresh_res = local_client.post("/auth/refresh", headers=CSRF_HEADERS)
            assert refresh_res.status_code == 503
    finally:
        app.dependency_overrides.clear()


def test_google_login_requires_oauth_configuration(db_session: Session) -> None:
    unconfigured = _make_test_settings(google_client_id=None, google_client_secret=None)
    app.dependency_overrides[get_db] = lambda: db_session
    app.dependency_overrides[get_settings] = lambda: unconfigured
    try:
        with TestClient(app) as local_client:
            response = local_client.get("/auth/google/login", follow_redirects=False)
            assert response.status_code == 503
    finally:
        app.dependency_overrides.clear()


def test_google_login_initiates_oauth_with_pkce_and_state_cookie(client: TestClient) -> None:
    response = client.get("/auth/google/login", follow_redirects=False)
    assert response.status_code == 302

    parsed = urlparse(response.headers["location"])
    assert parsed.scheme == "https"
    assert parsed.netloc == "accounts.google.com"
    assert parsed.path == "/o/oauth2/v2/auth"

    query = parse_qs(parsed.query)
    assert query["client_id"] == [TEST_GOOGLE_CLIENT_ID]
    assert query["redirect_uri"] == ["http://localhost:8000/auth/google/callback"]
    assert query["response_type"] == ["code"]
    assert query["scope"] == ["openid email profile"]
    assert query["code_challenge_method"] == ["S256"]
    assert len(query["state"][0]) > 20
    assert len(query["nonce"][0]) > 20
    assert len(query["code_challenge"][0]) > 20

    set_cookie = response.headers.get("set-cookie", "")
    assert "oauth_state=" in set_cookie
    assert "HttpOnly" in set_cookie
    assert "SameSite=lax" in set_cookie.lower() or "samesite=lax" in set_cookie.lower()


def test_google_callback_rejects_invalid_and_missing_inputs(client: TestClient) -> None:
    denied = client.get("/auth/google/callback?error=access_denied", follow_redirects=False)
    assert denied.status_code == 400

    missing_params = client.get("/auth/google/callback", follow_redirects=False)
    assert missing_params.status_code == 400

    missing_cookie = client.get(
        "/auth/google/callback?code=auth-code&state=some-state",
        follow_redirects=False,
    )
    assert missing_cookie.status_code == 400

    _state, _nonce = _initiate_google_login(client)
    mismatched = client.get(
        "/auth/google/callback?code=auth-code&state=wrong-state",
        follow_redirects=False,
    )
    assert mismatched.status_code == 400


def test_google_callback_rejects_expired_and_tampered_state_cookies(
    client: TestClient,
    test_settings: Settings,
) -> None:
    expired_state_jwt = jwt.encode(
        {
            "state": "expected-state",
            "nonce": "expected-nonce",
            "code_verifier": "verifier",
            "type": "oauth_state",
            "iat": datetime.now(UTC) - timedelta(minutes=20),
            "exp": datetime.now(UTC) - timedelta(minutes=5),
        },
        TEST_JWT_SECRET,
        algorithm="HS256",
    )
    client.cookies.set("oauth_state", expired_state_jwt)
    expired_res = client.get(
        "/auth/google/callback?code=auth-code&state=expected-state",
        follow_redirects=False,
    )
    assert expired_res.status_code == 400

    valid_state_jwt = create_oauth_state_token(
        state="expected-state",
        nonce="expected-nonce",
        code_verifier="verifier",
        settings=test_settings,
    )
    tampered_jwt = f"{valid_state_jwt[:-4]}XXXX"
    client.cookies.set("oauth_state", tampered_jwt)
    tampered_res = client.get(
        "/auth/google/callback?code=auth-code&state=expected-state",
        follow_redirects=False,
    )
    assert tampered_res.status_code == 400


@pytest.mark.parametrize(
    "token_kwargs",
    [
        {"aud": "wrong-google-client-id"},
        {"iss": "https://evil.example.com"},
        {"expires_delta": timedelta(minutes=-5)},
        {"signing_key": _OTHER_RSA_PRIVATE_KEY},
    ],
)
def test_google_callback_rejects_invalid_google_id_token_claims(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    token_kwargs: dict,
) -> None:
    state, nonce = _initiate_google_login(client)
    _mock_google_exchange(
        monkeypatch,
        id_token_factory=lambda: _build_google_id_token(nonce=nonce, **token_kwargs),
    )
    response = client.get(
        f"/auth/google/callback?code=auth-code&state={state}",
        follow_redirects=False,
    )
    assert response.status_code == 400


def test_google_callback_rejects_invalid_oidc_nonce_and_unverified_email(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    test_settings: Settings,
) -> None:
    state, nonce = _initiate_google_login(client)
    _mock_google_exchange(
        monkeypatch,
        id_token_factory=lambda: _build_google_id_token(nonce="wrong-nonce"),
    )
    bad_nonce = client.get(
        f"/auth/google/callback?code=auth-code&state={state}",
        follow_redirects=False,
    )
    assert bad_nonce.status_code == 400

    # verify_google_id_token itself must reject unverified email
    monkeypatch.setattr(
        "app.services.google_oauth.get_google_signing_key",
        lambda _id_token: _TEST_RSA_PUBLIC_KEY,
    )
    unverified_token = _build_google_id_token(nonce="direct-nonce", email_verified=False)
    with pytest.raises(GoogleUnverifiedEmailError):
        verify_google_id_token(
            id_token=unverified_token,
            expected_nonce="direct-nonce",
            settings=test_settings,
        )

    state2, nonce2 = _initiate_google_login(client)
    _mock_google_exchange(
        monkeypatch,
        id_token_factory=lambda: _build_google_id_token(
            nonce=nonce2,
            email_verified=False,
        ),
    )
    unverified = client.get(
        f"/auth/google/callback?code=auth-code&state={state2}",
        follow_redirects=False,
    )
    assert unverified.status_code == 403


def test_google_callback_creates_new_user_and_sets_secure_cookie_attributes(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    state, nonce = _initiate_google_login(client)
    _mock_google_exchange(
        monkeypatch,
        id_token_factory=lambda: _build_google_id_token(
            sub="google-new-user-1",
            email="NewUser@Example.com",
            name="New User",
            nonce=nonce,
        ),
    )

    response = client.get(
        f"/auth/google/callback?code=valid-code&state={state}",
        follow_redirects=False,
    )
    assert response.status_code == 302
    assert response.headers["location"] == "http://localhost:5173/dashboard"
    assert "access_token" not in response.headers["location"]
    assert "refresh_token" not in response.headers["location"]

    set_cookie_headers = response.headers.get_list("set-cookie")
    refresh_cookie_header = next(h for h in set_cookie_headers if h.startswith("refresh_token="))
    assert "HttpOnly" in refresh_cookie_header
    assert "Path=/auth" in refresh_cookie_header
    assert "samesite=lax" in refresh_cookie_header.lower()

    raw_refresh_cookie = client.cookies.get("refresh_token")
    assert raw_refresh_cookie is not None

    user = db_session.scalar(select(User).where(User.email == "newuser@example.com"))
    assert user is not None
    assert user.google_id == "google-new-user-1"
    assert user.name == "New User"

    session = db_session.scalar(select(AuthSession).where(AuthSession.user_id == user.id))
    assert session is not None
    assert session.refresh_token_hash != raw_refresh_cookie
    assert session.refresh_token_hash == hash_refresh_token(raw_refresh_cookie)
    assert session.revoked_at is None


def test_google_callback_signs_in_existing_user_and_links_by_verified_email(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    existing_unlinked = User(name="Existing", email="linked@example.com", google_id=None)
    db_session.add(existing_unlinked)
    db_session.flush()

    state, nonce = _initiate_google_login(client)
    _mock_google_exchange(
        monkeypatch,
        id_token_factory=lambda: _build_google_id_token(
            sub="google-linked-1",
            email="linked@example.com",
            name="Existing",
            nonce=nonce,
        ),
    )
    response = client.get(
        f"/auth/google/callback?code=code-1&state={state}",
        follow_redirects=False,
    )
    assert response.status_code == 302
    db_session.refresh(existing_unlinked)
    assert existing_unlinked.google_id == "google-linked-1"

    state2, nonce2 = _initiate_google_login(client)
    _mock_google_exchange(
        monkeypatch,
        id_token_factory=lambda: _build_google_id_token(
            sub="google-linked-1",
            email="linked@example.com",
            name="Existing Updated",
            nonce=nonce2,
        ),
    )
    response2 = client.get(
        f"/auth/google/callback?code=code-2&state={state2}",
        follow_redirects=False,
    )
    assert response2.status_code == 302
    users = db_session.scalars(select(User).where(User.email == "linked@example.com")).all()
    assert len(users) == 1
    assert users[0].name == "Existing Updated"


def test_google_callback_rejects_conflicting_google_id_for_email(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    existing = User(
        name="Original",
        email="conflict@example.com",
        google_id="original-google-sub",
    )
    db_session.add(existing)
    db_session.flush()

    state, nonce = _initiate_google_login(client)
    _mock_google_exchange(
        monkeypatch,
        id_token_factory=lambda: _build_google_id_token(
            sub="different-google-sub",
            email="conflict@example.com",
            nonce=nonce,
        ),
    )
    response = client.get(
        f"/auth/google/callback?code=code-conflict&state={state}",
        follow_redirects=False,
    )
    assert response.status_code == 409


def test_concurrent_google_signup_recovers_from_integrity_error(
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    google_user = GoogleUserInfo(
        sub="concurrent-google-sub",
        email="concurrent@example.com",
        email_verified=True,
        name="Concurrent User",
        picture=None,
    )

    original_commit = db_session.commit
    simulated_race_done = False

    def fake_commit() -> None:
        nonlocal simulated_race_done
        if not simulated_race_done:
            simulated_race_done = True
            db_session.rollback()
            # Simulate a concurrent request committing the user first
            winner = User(
                name="Concurrent User",
                email="concurrent@example.com",
                google_id="concurrent-google-sub",
            )
            db_session.add(winner)
            original_commit()
            raise IntegrityError("INSERT INTO users ...", {}, Exception("duplicate key"))
        original_commit()

    monkeypatch.setattr(db_session, "commit", fake_commit)
    resolved = get_or_create_google_user(db_session, google_user)
    assert resolved.email == "concurrent@example.com"
    assert resolved.google_id == "concurrent-google-sub"

    # Unrelated conflict with a different google_id still raises AccountLinkingConflictError
    conflicting = GoogleUserInfo(
        sub="other-sub",
        email="concurrent@example.com",
        email_verified=True,
        name="Other",
        picture=None,
    )
    with pytest.raises(AccountLinkingConflictError):
        get_or_create_google_user(db_session, conflicting)


def test_active_refresh_token_reuse_revokes_token_family(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    token_1 = _complete_google_login(
        client,
        monkeypatch,
        sub="google-reuse-user",
        email="reuse@example.com",
    )

    # Rotate token 1 -> token 2 without logging out
    refresh_1 = client.post("/auth/refresh", headers=CSRF_HEADERS)
    assert refresh_1.status_code == 200
    token_2 = client.cookies.get("refresh_token")
    access_token_2 = refresh_1.json()["access_token"]
    assert token_2 is not None
    assert token_2 != token_1

    # Confirm the active access token works before replay
    assert (
        client.get("/auth/me", headers={"Authorization": f"Bearer {access_token_2}"}).status_code
        == 200
    )

    # Replay token 1 while token 2 is still active
    client.cookies.set("refresh_token", token_1)
    replay_res = client.post("/auth/refresh", headers=CSRF_HEADERS)
    assert replay_res.status_code == 401
    set_cookie_header = replay_res.headers.get("set-cookie", "")
    assert "refresh_token=" in set_cookie_header
    assert "Max-Age=0" in set_cookie_header

    # Token 2 (the previously active token in the same family) must now be rejected
    client.cookies.set("refresh_token", token_2)
    token_2_res = client.post("/auth/refresh", headers=CSRF_HEADERS)
    assert token_2_res.status_code == 401

    # Access token bound to the revoked session family must also be rejected
    assert (
        client.get("/auth/me", headers={"Authorization": f"Bearer {access_token_2}"}).status_code
        == 401
    )


def test_me_logout_idempotency_and_oauth_token_type_rejection(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    test_settings: Settings,
) -> None:
    assert client.get("/auth/me").status_code == 401

    # OAuth state token must be rejected as an access token
    oauth_state_jwt = create_oauth_state_token(
        state="s",
        nonce="n",
        code_verifier="v",
        settings=test_settings,
    )
    assert (
        client.get("/auth/me", headers={"Authorization": f"Bearer {oauth_state_jwt}"}).status_code
        == 401
    )

    # Idempotent logout without any refresh cookie
    empty_logout = client.post("/auth/logout", headers=CSRF_HEADERS)
    assert empty_logout.status_code == 200
    assert empty_logout.json() == {"message": "Logged out successfully."}

    refresh_cookie = _complete_google_login(
        client,
        monkeypatch,
        sub="google-logout-user",
        email="logoutuser@example.com",
    )
    refresh_res = client.post("/auth/refresh", headers=CSRF_HEADERS)
    assert refresh_res.status_code == 200
    access_token = refresh_res.json()["access_token"]
    assert "google_id" not in refresh_res.json()["user"]

    me_res = client.get("/auth/me", headers={"Authorization": f"Bearer {access_token}"})
    assert me_res.status_code == 200
    assert me_res.json()["email"] == "logoutuser@example.com"

    assert (
        client.get("/auth/me", headers={"Authorization": "Bearer invalid.jwt.token"}).status_code
        == 401
    )

    logout_res = client.post("/auth/logout", headers=CSRF_HEADERS)
    assert logout_res.status_code == 200

    # Repeated logout (idempotent) still returns 200
    client.cookies.set("refresh_token", refresh_cookie)
    assert client.post("/auth/logout", headers=CSRF_HEADERS).status_code == 200

    assert (
        client.get("/auth/me", headers={"Authorization": f"Bearer {access_token}"}).status_code
        == 401
    )
    assert client.post("/auth/refresh", headers=CSRF_HEADERS).status_code == 401


def test_expired_access_token_and_expired_refresh_token_rejected(
    client: TestClient,
    db_session: Session,
) -> None:
    user = User(name="Expiry User", email="expiry@example.com", google_id="google-expiry")
    db_session.add(user)
    db_session.flush()

    expired_session = AuthSession(
        user_id=user.id,
        family_id=uuid.uuid4(),
        refresh_token_hash=hash_refresh_token("expired-raw-token"),
        expires_at=datetime.now(UTC) - timedelta(minutes=1),
    )
    active_session = AuthSession(
        user_id=user.id,
        family_id=uuid.uuid4(),
        refresh_token_hash=hash_refresh_token("active-raw-token"),
        expires_at=datetime.now(UTC) + timedelta(days=1),
    )
    db_session.add_all([expired_session, active_session])
    db_session.flush()

    client.cookies.set("refresh_token", "expired-raw-token")
    expired_refresh_res = client.post("/auth/refresh", headers=CSRF_HEADERS)
    assert expired_refresh_res.status_code == 401
    assert "Max-Age=0" in expired_refresh_res.headers.get("set-cookie", "")

    expired_jwt = jwt.encode(
        {
            "sub": str(user.id),
            "sid": str(active_session.id),
            "type": "access",
            "iat": datetime.now(UTC) - timedelta(minutes=20),
            "exp": datetime.now(UTC) - timedelta(minutes=5),
        },
        TEST_JWT_SECRET,
        algorithm="HS256",
    )
    assert (
        client.get("/auth/me", headers={"Authorization": f"Bearer {expired_jwt}"}).status_code
        == 401
    )


def test_csrf_origin_referer_validation_and_cors_headers(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Missing both Origin and Referer rejected
    assert client.post("/auth/refresh").status_code == 403
    assert client.post("/auth/logout").status_code == 403

    # Untrusted or malformed Origin / Referer rejected
    assert client.post("/auth/refresh", headers={"Origin": "https://evil.example"}).status_code == 403
    assert client.post("/auth/refresh", headers={"Origin": "null"}).status_code == 403
    assert client.post("/auth/logout", headers={"Referer": "https://evil.example/page"}).status_code == 403
    assert client.post("/auth/logout", headers={"Referer": "not-a-valid-url"}).status_code == 403

    # Valid Referer fallback accepted when Origin is absent
    _complete_google_login(
        client,
        monkeypatch,
        sub="google-csrf-user",
        email="csrf@example.com",
    )
    referer_refresh = client.post(
        "/auth/refresh",
        headers={"Referer": f"{FRONTEND_ORIGIN}/dashboard"},
    )
    assert referer_refresh.status_code == 200

    # CORS preflight / credential headers for allowed vs disallowed origin
    allowed_preflight = client.options(
        "/auth/refresh",
        headers={
            "Origin": FRONTEND_ORIGIN,
            "Access-Control-Request-Method": "POST",
        },
    )
    assert allowed_preflight.status_code == 200
    assert allowed_preflight.headers.get("access-control-allow-origin") == FRONTEND_ORIGIN
    assert allowed_preflight.headers.get("access-control-allow-credentials") == "true"

    disallowed_preflight = client.options(
        "/auth/refresh",
        headers={
            "Origin": "https://evil.example",
            "Access-Control-Request-Method": "POST",
        },
    )
    assert disallowed_preflight.headers.get("access-control-allow-origin") is None
