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
from sqlalchemy.exc import DBAPIError, IntegrityError, ProgrammingError
from sqlalchemy.orm import Session

from app.database import Settings, engine, get_db, get_settings
from app.main import app
from app.models import AuthSession, EmailVerificationOtp, PasswordResetToken, User
from app.services.auth_service import (
    AccountMethodConflictError,
    authenticate_google_user_with_intent,
)
from app.services.google_oauth import (
    GoogleUnverifiedEmailError,
    GoogleUserInfo,
    verify_google_id_token,
)
from app.services.security import (
    create_oauth_state_token,
    decode_access_token,
    hash_password,
    hash_password_reset_token,
    hash_refresh_token,
    verify_password,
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
    smtp_host: str | None = "smtp.test.local",
    smtp_from_email: str | None = "no-reply@codespacce.test",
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
        frontend_reset_password_path="/reset-password",
        cookie_secure=False,
        cookie_samesite="lax",
        smtp_host=smtp_host,
        smtp_port=587,
        smtp_from_email=smtp_from_email,
        smtp_use_tls=True,
        smtp_use_ssl=False,
        password_reset_expire_minutes=30,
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


def _initiate_google_login(client: TestClient, *, intent: str = "login") -> tuple[str, str]:
    response = client.get(f"/auth/google/login?intent={intent}", follow_redirects=False)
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
    intent: str = "signup",
) -> str:
    state, nonce = _initiate_google_login(client, intent=intent)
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
    state, nonce = _initiate_google_login(client, intent="signup")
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
    assert user.auth_provider == "google"
    assert user.email_verified is True
    assert user.password_hash is None
    assert user.name == "New User"

    session = db_session.scalar(select(AuthSession).where(AuthSession.user_id == user.id))
    assert session is not None
    assert session.refresh_token_hash != raw_refresh_cookie
    assert session.refresh_token_hash == hash_refresh_token(raw_refresh_cookie)
    assert session.revoked_at is None


def test_google_callback_enforces_signup_vs_login_intent_and_blocks_account_linking(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # 1. Unknown user on intent=login is rejected without creating an account
    login_state, login_nonce = _initiate_google_login(client, intent="login")
    _mock_google_exchange(
        monkeypatch,
        id_token_factory=lambda: _build_google_id_token(
            sub="google-unregistered-1",
            email="neversignedup@example.com",
            name="Never Signed Up",
            nonce=login_nonce,
        ),
    )
    missing_res = client.get(
        f"/auth/google/callback?code=code-missing&state={login_state}",
        headers={"Accept": "text/html"},
        follow_redirects=False,
    )
    assert missing_res.status_code == 302
    assert missing_res.headers["location"] == "http://localhost:5173/login?oauth_error=account_not_found"
    assert db_session.scalar(select(User).where(User.email == "neversignedup@example.com")) is None

    # 2. Same user completes explicit intent=signup -> creates google user
    signup_state, signup_nonce = _initiate_google_login(client, intent="signup")
    _mock_google_exchange(
        monkeypatch,
        id_token_factory=lambda: _build_google_id_token(
            sub="google-unregistered-1",
            email="neversignedup@example.com",
            name="Signed Up Google",
            nonce=signup_nonce,
        ),
    )
    signup_res = client.get(
        f"/auth/google/callback?code=code-signup&state={signup_state}",
        follow_redirects=False,
    )
    assert signup_res.status_code == 302
    assert signup_res.headers["location"] == "http://localhost:5173/dashboard"

    created = db_session.scalar(select(User).where(User.email == "neversignedup@example.com"))
    assert created is not None
    assert created.auth_provider == "google"
    assert created.password_hash is None

    # 3. Existing Google account signs in via intent=login
    login_state_2, login_nonce_2 = _initiate_google_login(client, intent="login")
    _mock_google_exchange(
        monkeypatch,
        id_token_factory=lambda: _build_google_id_token(
            sub="google-unregistered-1",
            email="neversignedup@example.com",
            name="Signed Up Updated",
            nonce=login_nonce_2,
        ),
    )
    ok_login = client.get(
        f"/auth/google/callback?code=code-login-2&state={login_state_2}",
        follow_redirects=False,
    )
    assert ok_login.status_code == 302
    db_session.refresh(created)
    assert created.name == "Signed Up Updated"

    # 4. Existing email/password user CANNOT use Google login or Google signup (no linking)
    email_user = User(
        name="Email User",
        email="emailonly@example.com",
        auth_provider="email",
        email_verified=True,
        password_hash=hash_password("StrongPassword123!"),
    )
    db_session.add(email_user)
    db_session.flush()

    for attempt_intent, expected_path in (("login", "/login"), ("signup", "/register")):
        st, nc = _initiate_google_login(client, intent=attempt_intent)
        _mock_google_exchange(
            monkeypatch,
            id_token_factory=lambda _nc=nc: _build_google_id_token(
                sub="google-for-email-user",
                email="emailonly@example.com",
                name="Email User",
                nonce=_nc,
            ),
        )
        blocked_api = client.get(
            f"/auth/google/callback?code=code-block-{attempt_intent}&state={st}",
            follow_redirects=False,
        )
        assert blocked_api.status_code == 409

        st_html, nc_html = _initiate_google_login(client, intent=attempt_intent)
        _mock_google_exchange(
            monkeypatch,
            id_token_factory=lambda _nc=nc_html: _build_google_id_token(
                sub="google-for-email-user",
                email="emailonly@example.com",
                name="Email User",
                nonce=_nc,
            ),
        )
        blocked_html = client.get(
            f"/auth/google/callback?code=code-html-{attempt_intent}&state={st_html}",
            headers={"Accept": "text/html"},
            follow_redirects=False,
        )
        assert blocked_html.status_code == 302
        assert (
            blocked_html.headers["location"]
            == f"http://localhost:5173{expected_path}?oauth_error=use_password"
        )

    db_session.refresh(email_user)
    assert email_user.auth_provider == "email"
    assert email_user.google_id is None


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
    resolved = authenticate_google_user_with_intent(db_session, google_user, intent="signup")
    assert resolved.email == "concurrent@example.com"
    assert resolved.google_id == "concurrent-google-sub"
    assert resolved.auth_provider == "google"
    assert resolved.password_hash is None

    # Conflicting google_id raises AccountMethodConflictError
    conflicting = GoogleUserInfo(
        sub="other-sub",
        email="concurrent@example.com",
        email_verified=True,
        name="Other",
        picture=None,
    )
    with pytest.raises(AccountMethodConflictError):
        authenticate_google_user_with_intent(db_session, conflicting, intent="signup")

    email_user = User(
        name="Email Conflicting",
        email="emailconflict@example.com",
        auth_provider="email",
        email_verified=True,
        password_hash=hash_password("StrongPass123!"),
    )
    db_session.add(email_user)
    db_session.flush()
    with pytest.raises(AccountMethodConflictError):
        authenticate_google_user_with_intent(
            db_session,
            GoogleUserInfo(
                sub="google-conf-email",
                email="emailconflict@example.com",
                email_verified=True,
                name="Email Conflicting",
                picture=None,
            ),
            intent="signup",
        )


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


def test_forgot_password_requires_smtp_config_without_enumeration(db_session: Session) -> None:
    unconfigured = _make_test_settings(smtp_host=None, smtp_from_email=None)
    user = User(name="Reset User", email="exists@example.com", google_id="google-smtp-miss")
    db_session.add(user)
    db_session.flush()

    app.dependency_overrides[get_db] = lambda: db_session
    app.dependency_overrides[get_settings] = lambda: unconfigured
    try:
        with TestClient(app) as local_client:
            res_existing = local_client.post(
                "/auth/forgot-password",
                json={"email": "exists@example.com"},
            )
            res_missing = local_client.post(
                "/auth/forgot-password",
                json={"email": "missing@example.com"},
            )
            assert res_existing.status_code == 503
            assert res_missing.status_code == 503
            assert res_existing.json() == res_missing.json()
    finally:
        app.dependency_overrides.clear()


def test_forgot_password_generic_response_and_smtp_delivery(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sent_messages: list[dict[str, object]] = []

    class FakeSMTP:
        def __init__(self, host: str, port: int, timeout: float = 10.0) -> None:
            sent_messages.append({"host": host, "port": port, "timeout": timeout})

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb) -> None:
            return None

        def ehlo(self) -> None:
            pass

        def starttls(self) -> None:
            sent_messages[-1]["tls"] = True

        def send_message(self, message) -> None:
            sent_messages[-1]["to"] = message["To"]
            sent_messages[-1]["subject"] = message["Subject"]
            sent_messages[-1]["body"] = message.get_body(preferencelist=("plain",)).get_content()

    monkeypatch.setattr("app.services.email_service.smtplib.SMTP", FakeSMTP)

    user = User(
        name="Reset User",
        email="resetuser@example.com",
        auth_provider="email",
        email_verified=True,
        password_hash=hash_password("InitialPass123!"),
    )
    google_user = User(
        name="Google Reset Blocked",
        email="googleblockedreset@example.com",
        google_id="google-blocked-reset-1",
    )
    db_session.add_all([user, google_user])
    db_session.flush()

    missing_res = client.post(
        "/auth/forgot-password",
        json={"email": "nobody@example.com"},
    )
    google_res = client.post(
        "/auth/forgot-password",
        json={"email": "googleblockedreset@example.com"},
    )
    existing_res = client.post(
        "/auth/forgot-password",
        json={"email": "  ResetUser@Example.com  "},
    )

    assert missing_res.status_code == 200
    assert google_res.status_code == 200
    assert existing_res.status_code == 200
    assert missing_res.json() == existing_res.json()
    assert google_res.json() == existing_res.json()
    assert len(sent_messages) == 1
    assert sent_messages[0]["to"] == "resetuser@example.com"
    assert sent_messages[0]["tls"] is True

    body = str(sent_messages[0]["body"])
    assert "http://localhost:5173/reset-password?token=" in body
    raw_token = body.split("token=")[1].splitlines()[0].strip()
    assert len(raw_token) >= 32

    stored = db_session.scalar(
        select(PasswordResetToken).where(
            PasswordResetToken.token_hash == hash_password_reset_token(raw_token)
        )
    )
    assert stored is not None
    assert stored.user_id == user.id
    assert stored.used_at is None


def test_reset_password_updates_hash_enforces_single_use_and_revokes_sessions(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured_urls: list[str] = []

    def fake_send_email(*, reset_url: str, **_kwargs) -> None:
        captured_urls.append(reset_url)

    monkeypatch.setattr("app.services.auth_service.send_password_reset_email", fake_send_email)

    flow_user = User(
        name="Flow User",
        email="flowuser@example.com",
        auth_provider="email",
        email_verified=True,
        password_hash=hash_password("OldFlowPass123!"),
    )
    db_session.add(flow_user)
    db_session.flush()

    login_res = client.post(
        "/auth/login",
        json={"email": "flowuser@example.com", "password": "OldFlowPass123!"},
    )
    assert login_res.status_code == 200
    refresh_cookie = login_res.cookies.get("refresh_token")
    assert refresh_cookie is not None
    refresh_res = client.post("/auth/refresh", headers=CSRF_HEADERS)
    assert refresh_res.status_code == 200
    active_access_token = refresh_res.json()["access_token"]

    req_res = client.post(
        "/auth/forgot-password",
        json={"email": "flowuser@example.com"},
    )
    assert req_res.status_code == 200
    assert len(captured_urls) == 1

    parsed = urlparse(captured_urls[0])
    raw_token = parse_qs(parsed.query)["token"][0]

    # Invalid token rejected
    bad_reset = client.post(
        "/auth/reset-password",
        json={"token": "invalid-reset-token-1234567890", "new_password": "NewStrongPassword1!"},
    )
    assert bad_reset.status_code == 400

    # Valid token resets password
    ok_reset = client.post(
        "/auth/reset-password",
        json={"token": raw_token, "new_password": "NewStrongPassword1!"},
    )
    assert ok_reset.status_code == 200
    assert ok_reset.json() == {"message": "Password has been reset successfully."}

    user = db_session.scalar(select(User).where(User.email == "flowuser@example.com"))
    assert user is not None
    assert verify_password("NewStrongPassword1!", user.password_hash) is True
    assert verify_password("WrongPassword1!", user.password_hash) is False

    # Token is single-use
    replay_reset = client.post(
        "/auth/reset-password",
        json={"token": raw_token, "new_password": "AnotherPassword2!"},
    )
    assert replay_reset.status_code == 400

    # Active sessions are revoked after password reset
    assert (
        client.get("/auth/me", headers={"Authorization": f"Bearer {active_access_token}"}).status_code
        == 401
    )
    client.cookies.set("refresh_token", refresh_cookie)
    assert client.post("/auth/refresh", headers=CSRF_HEADERS).status_code == 401


def test_reset_password_rejects_expired_token_and_smtp_failure_rolls_back(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user = User(
        name="Expired User",
        email="expiredreset@example.com",
        auth_provider="email",
        email_verified=True,
        password_hash=hash_password("ExpiredResetPass1!"),
    )
    db_session.add(user)
    db_session.flush()

    expired_raw = "expired-single-use-reset-token-1234567890"
    expired_row = PasswordResetToken(
        user_id=user.id,
        token_hash=hash_password_reset_token(expired_raw),
        expires_at=datetime.now(UTC) - timedelta(minutes=1),
    )
    db_session.add(expired_row)
    db_session.flush()

    expired_res = client.post(
        "/auth/reset-password",
        json={"token": expired_raw, "new_password": "ValidPassword1!"},
    )
    assert expired_res.status_code == 400

    # Simulate SMTP outage and ensure no dangling reset token remains
    def failing_smtp(*_args, **_kwargs) -> None:
        from app.services.email_service import EmailDeliveryError

        raise EmailDeliveryError("Unable to send password reset email right now.")

    monkeypatch.setattr("app.services.auth_service.send_password_reset_email", failing_smtp)
    failed_req = client.post(
        "/auth/forgot-password",
        json={"email": "expiredreset@example.com"},
    )
    assert failed_req.status_code == 503
    remaining_tokens = db_session.scalars(
        select(PasswordResetToken).where(
            PasswordResetToken.user_id == user.id,
            PasswordResetToken.used_at.is_(None),
        )
    ).all()
    assert remaining_tokens == []


def test_password_login_success_sets_httponly_cookie_and_refresh_rotates_session(
    client: TestClient,
    db_session: Session,
) -> None:
    user = User(
        name="Password User",
        email="passworduser@example.com",
        auth_provider="email",
        email_verified=True,
        password_hash=hash_password("StrongPassword123!"),
    )
    db_session.add(user)
    db_session.flush()

    login_res = client.post(
        "/auth/login",
        json={"email": "  PasswordUser@Example.COM ", "password": "StrongPassword123!"},
    )
    assert login_res.status_code == 200
    body = login_res.json()
    assert body["token_type"] == "bearer"
    assert isinstance(body["access_token"], str) and body["access_token"]
    assert body["expires_in"] == 900
    assert body["user"]["email"] == "passworduser@example.com"
    assert body["user"]["name"] == "Password User"
    assert body["user"]["auth_provider"] == "email"
    assert body["user"]["email_verified"] is True
    assert "refresh_token" not in body

    raw_cookie = login_res.cookies.get("refresh_token")
    assert raw_cookie is not None
    set_cookie_header = login_res.headers.get("set-cookie", "").lower()
    assert "httponly" in set_cookie_header
    assert "samesite=lax" in set_cookie_header
    assert "path=/auth" in set_cookie_header

    # Returned access token authenticates /auth/me
    me_res = client.get(
        "/auth/me",
        headers={"Authorization": f"Bearer {body['access_token']}"},
    )
    assert me_res.status_code == 200
    assert me_res.json()["email"] == "passworduser@example.com"

    # Subsequent /auth/refresh rotates the refresh cookie and issues a new access token
    refresh_res = client.post("/auth/refresh", headers=CSRF_HEADERS)
    assert refresh_res.status_code == 200
    refreshed_body = refresh_res.json()
    rotated_cookie = refresh_res.cookies.get("refresh_token")
    assert rotated_cookie is not None
    assert rotated_cookie != raw_cookie
    assert refreshed_body["user"]["email"] == "passworduser@example.com"

    # Old cookie cannot be reused
    client.cookies.set("refresh_token", raw_cookie)
    reused_res = client.post("/auth/refresh", headers=CSRF_HEADERS)
    assert reused_res.status_code == 401


def test_password_login_rejects_wrong_password_unknown_email_and_google_only_user(
    client: TestClient,
    db_session: Session,
) -> None:
    password_user = User(
        name="Real User",
        email="real@example.com",
        auth_provider="email",
        email_verified=True,
        password_hash=hash_password("CorrectHorse1!"),
    )
    google_only_user = User(
        name="Google Only",
        email="googleonly@example.com",
        google_id="google-sub-only-1",
        password_hash=None,
    )
    db_session.add_all([password_user, google_only_user])
    db_session.flush()

    wrong_pw = client.post(
        "/auth/login",
        json={"email": "real@example.com", "password": "WrongPassword!"},
    )
    unknown_email = client.post(
        "/auth/login",
        json={"email": "nobody@example.com", "password": "WrongPassword!"},
    )
    google_only = client.post(
        "/auth/login",
        json={"email": "googleonly@example.com", "password": "SomePassword1!"},
    )

    for res in (wrong_pw, unknown_email, google_only):
        assert res.status_code == 401
        assert res.json()["detail"] == "Invalid email or password."
        assert res.cookies.get("refresh_token") is None


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"email": "user@example.com"},
        {"password": "SecretPassword1!"},
        {"email": "not-an-email", "password": "SecretPassword1!"},
        {"email": "user@example.com", "password": ""},
    ],
)
def test_password_login_validates_request_body(
    client: TestClient,
    payload: dict[str, object],
) -> None:
    response = client.post("/auth/login", json=payload)
    assert response.status_code == 422


def test_refresh_missing_or_invalid_cookie_returns_401(client: TestClient) -> None:
    missing = client.post("/auth/refresh", headers=CSRF_HEADERS)
    assert missing.status_code == 401
    assert missing.json()["detail"] == "Missing refresh token."

    client.cookies.set("refresh_token", "invalid-or-forged-refresh-token")
    invalid = client.post("/auth/refresh", headers=CSRF_HEADERS)
    assert invalid.status_code == 401
    assert invalid.json()["detail"] == "Invalid refresh token."


def test_password_login_logout_invalidates_refresh_and_access_session(
    client: TestClient,
    db_session: Session,
) -> None:
    user = User(
        name="Logout User",
        email="logoutuser@example.com",
        auth_provider="email",
        email_verified=True,
        password_hash=hash_password("LogoutPass123!"),
    )
    db_session.add(user)
    db_session.flush()

    login_res = client.post(
        "/auth/login",
        json={"email": "logoutuser@example.com", "password": "LogoutPass123!"},
    )
    assert login_res.status_code == 200
    access_token = login_res.json()["access_token"]
    refresh_cookie = login_res.cookies.get("refresh_token")
    assert refresh_cookie is not None

    logout_res = client.post("/auth/logout", headers=CSRF_HEADERS)
    assert logout_res.status_code == 200
    assert logout_res.json() == {"message": "Logged out successfully."}

    # Both /auth/me (with prior access token) and /auth/refresh (with prior cookie) are now rejected
    me_after = client.get("/auth/me", headers={"Authorization": f"Bearer {access_token}"})
    assert me_after.status_code == 401

    client.cookies.set("refresh_token", refresh_cookie)
    refresh_after = client.post("/auth/refresh", headers=CSRF_HEADERS)
    assert refresh_after.status_code == 401


def test_google_login_redirects_loopback_host_and_completes_callback_on_localhost(
    db_session: Session,
    test_settings: Settings,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    app.dependency_overrides[get_db] = lambda: db_session
    app.dependency_overrides[get_settings] = lambda: test_settings
    try:
        # 1. Request arriving on 127.0.0.1 redirects cleanly to canonical localhost host
        # before issuing oauth_state so cookies are never orphaned on 127.0.0.1.
        with TestClient(app, base_url="http://127.0.0.1:8000") as ip_client:
            canon_res = ip_client.get("/auth/google/login", follow_redirects=False)
            assert canon_res.status_code == 307
            assert canon_res.headers["location"] == "http://localhost:8000/auth/google/login?intent=login"
            assert canon_res.cookies.get("oauth_state") is None

            signup_canon_res = ip_client.get(
                "/auth/google/login?intent=signup",
                follow_redirects=False,
            )
            assert signup_canon_res.status_code == 307
            assert (
                signup_canon_res.headers["location"]
                == "http://localhost:8000/auth/google/login?intent=signup"
            )

        # 2. Full signup -> callback flow on http://localhost:8000 preserves oauth_state cookie
        with TestClient(app, base_url="http://localhost:8000") as localhost_client:
            login_res = localhost_client.get(
                "/auth/google/login?intent=signup",
                follow_redirects=False,
            )
            assert login_res.status_code == 302
            set_cookie = login_res.headers.get("set-cookie", "").lower()
            assert "oauth_state=" in set_cookie
            assert "httponly" in set_cookie
            assert "samesite=lax" in set_cookie
            assert "path=/auth/google" in set_cookie
            assert "secure" not in set_cookie
            assert localhost_client.cookies.get("oauth_state") is not None

            parsed = urlparse(login_res.headers["location"])
            query = parse_qs(parsed.query)
            state = query["state"][0]
            nonce = query["nonce"][0]

            _mock_google_exchange(
                monkeypatch,
                id_token_factory=lambda: _build_google_id_token(
                    sub="google-localhost-1",
                    email="localhost.oauth@example.com",
                    name="Localhost OAuth",
                    nonce=nonce,
                ),
            )
            cb_res = localhost_client.get(
                f"/auth/google/callback?code=valid-code&state={state}",
                follow_redirects=False,
            )
            assert cb_res.status_code == 302
            assert cb_res.headers["location"] == "http://localhost:5173/dashboard"
            assert localhost_client.cookies.get("refresh_token") is not None
    finally:
        app.dependency_overrides.clear()


def test_google_id_token_allows_minor_clock_skew_leeway(
    test_settings: Settings,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        "app.services.google_oauth.get_google_signing_key",
        lambda _id_token: _TEST_RSA_PUBLIC_KEY,
    )

    now = datetime.now(UTC)
    skewed_token = jwt.encode(
        {
            "sub": "google-skew-user",
            "email": "skew@example.com",
            "email_verified": True,
            "name": "Skew User",
            "nonce": "skew-nonce",
            "aud": TEST_GOOGLE_CLIENT_ID,
            "iss": "https://accounts.google.com",
            "iat": now + timedelta(seconds=20),
            "exp": now + timedelta(minutes=5),
        },
        _TEST_RSA_PRIVATE_KEY,
        algorithm="RS256",
        headers={"kid": "test-google-key-1"},
    )

    info = verify_google_id_token(
        id_token=skewed_token,
        expected_nonce="skew-nonce",
        settings=test_settings,
    )
    assert info.email == "skew@example.com"


def test_email_registration_otp_verification_and_login_flow(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sent_otps: list[dict[str, str]] = []

    def fake_send_otp(*, to_email: str, user_name: str, otp_code: str, **_kwargs) -> None:
        sent_otps.append(
            {
                "email": to_email,
                "name": user_name,
                "code": otp_code,
            }
        )

    monkeypatch.setattr("app.services.auth_service.send_registration_otp_email", fake_send_otp)

    reg_res = client.post(
        "/auth/register",
        json={
            "name": "Aarav Sharma",
            "email": "  Aarav.Sharma@Gmail.com ",
            "password": "MyPassword123",
        },
    )
    assert reg_res.status_code == 201
    reg_body = reg_res.json()
    assert reg_body["email"] == "aarav.sharma@gmail.com"
    assert reg_body["requires_otp"] is True
    assert reg_body["expires_in_seconds"] == 600
    assert reg_body["resend_cooldown_seconds"] == 30
    assert len(sent_otps) == 1
    assert len(sent_otps[0]["code"]) == 4

    user = db_session.scalar(select(User).where(User.email == "aarav.sharma@gmail.com"))
    assert user is not None
    assert user.auth_provider == "email"
    assert user.email_verified is False
    assert user.google_id is None
    assert user.password_hash is not None
    assert user.password_hash != "MyPassword123"
    assert verify_password("MyPassword123", user.password_hash) is True

    otp_row = db_session.scalar(
        select(EmailVerificationOtp).where(EmailVerificationOtp.user_id == user.id)
    )
    assert otp_row is not None
    assert otp_row.otp_hash != sent_otps[0]["code"]
    assert otp_row.used_at is None

    # Login blocked before email verification
    pre_verify_login = client.post(
        "/auth/login",
        json={"email": "aarav.sharma@gmail.com", "password": "MyPassword123"},
    )
    assert pre_verify_login.status_code == 403
    assert pre_verify_login.cookies.get("refresh_token") is None

    # Wrong OTP rejected without verifying user
    wrong_otp = client.post(
        "/auth/verify-otp",
        json={"email": "aarav.sharma@gmail.com", "code": "0000" if sent_otps[0]["code"] != "0000" else "9999"},
    )
    assert wrong_otp.status_code == 400
    db_session.refresh(user)
    assert user.email_verified is False

    # Valid OTP verifies user and sets session
    verify_res = client.post(
        "/auth/verify-otp",
        json={"email": "  Aarav.Sharma@Gmail.com ", "code": sent_otps[0]["code"]},
    )
    assert verify_res.status_code == 200
    verify_body = verify_res.json()
    assert verify_body["user"]["email"] == "aarav.sharma@gmail.com"
    assert verify_body["user"]["auth_provider"] == "email"
    assert verify_body["user"]["email_verified"] is True
    assert verify_res.cookies.get("refresh_token") is not None

    db_session.refresh(user)
    assert user.email_verified is True

    # Replay of same OTP is rejected
    replay_otp = client.post(
        "/auth/verify-otp",
        json={"email": "aarav.sharma@gmail.com", "code": sent_otps[0]["code"]},
    )
    assert replay_otp.status_code in (400, 409)

    # Login now succeeds
    ok_login = client.post(
        "/auth/login",
        json={"email": "aarav.sharma@gmail.com", "password": "MyPassword123"},
    )
    assert ok_login.status_code == 200
    assert ok_login.json()["user"]["email_verified"] is True


def test_registration_conflicts_with_google_and_verified_email_accounts(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sent_otps: list[str] = []
    monkeypatch.setattr(
        "app.services.auth_service.send_registration_otp_email",
        lambda *, otp_code, **_kwargs: sent_otps.append(otp_code),
    )

    google_user = User(
        name="Google Account",
        email="guser@gmail.com",
        google_id="google-conflict-reg-1",
    )
    verified_email_user = User(
        name="Verified Email",
        email="verified@example.com",
        auth_provider="email",
        email_verified=True,
        password_hash=hash_password("ValidPass123"),
    )
    db_session.add_all([google_user, verified_email_user])
    db_session.flush()

    google_conflict = client.post(
        "/auth/register",
        json={"name": "Attacker", "email": "guser@gmail.com", "password": "ValidPass123"},
    )
    assert google_conflict.status_code == 409
    assert "google" in google_conflict.json()["detail"].lower()
    db_session.refresh(google_user)
    assert google_user.password_hash is None

    email_conflict = client.post(
        "/auth/register",
        json={"name": "Duplicate", "email": "verified@example.com", "password": "ValidPass123"},
    )
    assert email_conflict.status_code == 409

    # Registering an existing unverified account again re-issues OTP without duplicating user row
    first_reg = client.post(
        "/auth/register",
        json={"name": "Pending First", "email": "pending@example.com", "password": "Password123"},
    )
    assert first_reg.status_code == 201
    # Age first OTP beyond cooldown so second pending register is permitted
    pending_user = db_session.scalar(select(User).where(User.email == "pending@example.com"))
    assert pending_user is not None
    pending_otp = db_session.scalar(
        select(EmailVerificationOtp).where(EmailVerificationOtp.user_id == pending_user.id)
    )
    assert pending_otp is not None
    pending_otp.created_at = datetime.now(UTC) - timedelta(seconds=60)
    db_session.flush()

    second_reg = client.post(
        "/auth/register",
        json={"name": "Pending Updated", "email": "pending@example.com", "password": "NewPassword456"},
    )
    assert second_reg.status_code == 201
    assert len(db_session.scalars(select(User).where(User.email == "pending@example.com")).all()) == 1
    db_session.refresh(pending_user)
    assert pending_user.name == "Pending Updated"
    assert verify_password("NewPassword456", pending_user.password_hash) is True


@pytest.mark.parametrize(
    "payload",
    [
        {"name": "A", "email": "valid@example.com", "password": "Password123"},
        {"name": "Valid Name", "email": "not-an-email", "password": "Password123"},
        {"name": "Valid Name", "email": "valid@example.com", "password": "short1"},
        {"name": "Valid Name", "email": "valid@example.com", "password": "onlyletters"},
        {"name": "Valid Name", "email": "valid@example.com", "password": "12345678"},
    ],
)
def test_register_validates_fields(client: TestClient, payload: dict[str, object]) -> None:
    response = client.post("/auth/register", json=payload)
    assert response.status_code == 422


def test_register_requires_smtp_and_rolls_back_on_delivery_failure(
    db_session: Session,
) -> None:
    unconfigured = _make_test_settings(smtp_host=None, smtp_from_email=None)
    app.dependency_overrides[get_db] = lambda: db_session
    app.dependency_overrides[get_settings] = lambda: unconfigured
    try:
        with TestClient(app) as local_client:
            res = local_client.post(
                "/auth/register",
                json={
                    "name": "No SMTP User",
                    "email": "nosmtp@example.com",
                    "password": "Password123",
                },
            )
            assert res.status_code == 503
            assert db_session.scalar(select(User).where(User.email == "nosmtp@example.com")) is None
    finally:
        app.dependency_overrides.clear()


def test_otp_expiration_attempt_lockout_and_resend_cooldown(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sent_otps: list[str] = []
    monkeypatch.setattr(
        "app.services.auth_service.send_registration_otp_email",
        lambda *, otp_code, **_kwargs: sent_otps.append(otp_code),
    )

    assert (
        client.post(
            "/auth/register",
            json={"name": "Lockout User", "email": "lockout@example.com", "password": "Password123"},
        ).status_code
        == 201
    )

    # Immediate resend respects 30s cooldown
    too_soon = client.post("/auth/resend-otp", json={"email": "lockout@example.com"})
    assert too_soon.status_code == 429
    assert int(too_soon.headers["retry-after"]) >= 1

    # 5 wrong attempts trigger lockout (429)
    wrong_code = "0000" if sent_otps[0] != "0000" else "9999"
    for _ in range(4):
        res = client.post(
            "/auth/verify-otp",
            json={"email": "lockout@example.com", "code": wrong_code},
        )
        assert res.status_code == 400
    fifth = client.post(
        "/auth/verify-otp",
        json={"email": "lockout@example.com", "code": wrong_code},
    )
    assert fifth.status_code == 429

    # Even the previously valid OTP is now invalidated and requires requesting a new code
    locked_out = client.post(
        "/auth/verify-otp",
        json={"email": "lockout@example.com", "code": sent_otps[0]},
    )
    assert locked_out.status_code == 400
    assert "new otp" in locked_out.json()["detail"].lower()

    # Age first OTP past cooldown -> resend succeeds with fresh code
    user = db_session.scalar(select(User).where(User.email == "lockout@example.com"))
    assert user is not None
    latest_otp = db_session.scalar(
        select(EmailVerificationOtp)
        .where(EmailVerificationOtp.user_id == user.id)
        .order_by(EmailVerificationOtp.id.desc())
    )
    assert latest_otp is not None
    latest_otp.created_at = datetime.now(UTC) - timedelta(seconds=45)
    db_session.flush()

    resend_ok = client.post("/auth/resend-otp", json={"email": "lockout@example.com"})
    assert resend_ok.status_code == 200
    assert resend_ok.json()["sent"] is True
    assert len(sent_otps) == 2

    # Expire newest OTP -> returns 410 Gone
    newest_otp = db_session.scalar(
        select(EmailVerificationOtp)
        .where(EmailVerificationOtp.user_id == user.id, EmailVerificationOtp.used_at.is_(None))
        .order_by(EmailVerificationOtp.id.desc())
    )
    assert newest_otp is not None
    newest_otp.expires_at = datetime.now(UTC) - timedelta(minutes=1)
    db_session.flush()

    expired_res = client.post(
        "/auth/verify-otp",
        json={"email": "lockout@example.com", "code": sent_otps[1]},
    )
    assert expired_res.status_code == 410


def _assert_check_constraint_violation(exc: DBAPIError, constraint_name: str) -> None:
    """Verify PostgreSQL check-constraint violation (SQLSTATE 23514) across drivers."""
    orig = exc.orig
    sqlstate = getattr(orig, "sqlstate", None)
    if sqlstate is None and getattr(orig, "args", None) and isinstance(orig.args[0], dict):
        sqlstate = orig.args[0].get("C")
    assert sqlstate == "23514"
    assert constraint_name in str(exc)


def test_database_check_constraint_enforces_mutually_exclusive_providers(
    db_session: Session,
) -> None:
    bad_email_with_google = User(
        name="Invalid Mixed",
        email="mixed1@example.com",
        auth_provider="email",
        google_id="should-not-exist",
    )
    db_session.add(bad_email_with_google)
    with pytest.raises((IntegrityError, ProgrammingError)) as exc_info:
        db_session.flush()
    _assert_check_constraint_violation(exc_info.value, "ck_users_provider_credentials")
    db_session.rollback()

    bad_google_with_pw = User(
        name="Invalid Google PW",
        email="mixed2@example.com",
        auth_provider="google",
        google_id="valid-sub",
        password_hash=hash_password("ShouldFail123"),
    )
    db_session.add(bad_google_with_pw)
    with pytest.raises((IntegrityError, ProgrammingError)) as exc_info:
        db_session.flush()
    _assert_check_constraint_violation(exc_info.value, "ck_users_provider_credentials")
    db_session.rollback()

    bad_google_missing_sub = User(
        name="Missing Sub",
        email="mixed3@example.com",
        auth_provider="google",
        google_id=None,
    )
    db_session.add(bad_google_missing_sub)
    with pytest.raises((IntegrityError, ProgrammingError)) as exc_info:
        db_session.flush()
    _assert_check_constraint_violation(exc_info.value, "ck_users_provider_credentials")
    db_session.rollback()

