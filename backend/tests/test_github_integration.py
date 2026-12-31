"""Mocked integration tests for GitHub OAuth, discovery, import, push, and pull."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
import base64
import json
from typing import Any
from urllib.parse import parse_qs, urlparse

from fastapi.testclient import TestClient
import httpx
import jwt
import pytest

from app.database.config import Settings
from app.integrations.backend_contracts import Developer4Settings, ProjectRole
from app.routes.github import get_github_client, router as github_router
from app.services.github_client import GitHubClient
from app.services.token_crypto import TokenCrypto
from tests.d4_fixtures import InMemoryWorkspaceStore, build_d4_test_app, make_test_settings


def _make_mock_app(handler):
    store = InMemoryWorkspaceStore(rbac_active=True)
    owner = store.seed_user(name="Owner", email="owner@example.com")
    other = store.seed_user(name="Other", email="other@example.com")
    user_box = {"user": owner}
    settings = make_test_settings()
    transport = httpx.MockTransport(handler)
    app = build_d4_test_app(store, user_box, settings, github_router)
    app.dependency_overrides[get_github_client] = lambda: GitHubClient(
        settings,
        transport=transport,
    )
    client = TestClient(app)
    return store, owner, other, user_box, settings, client


def _set_state_cookie(client: TestClient, name: str, value: str) -> None:
    client.cookies.clear()
    client.cookies.set(name, value, path="/github/callback")


def _connect_owner_github(client: TestClient) -> None:
    res = client.get("/github/connect")
    assert res.status_code == 200
    auth_url = res.json()["authorization_url"]
    assert "state=" in auth_url
    state = auth_url.split("state=")[1].split("&")[0]
    cb = client.get(f"/github/callback?code=oauth-code-1&state={state}", follow_redirects=False)
    assert cb.status_code == 302


def test_github_oauth_connect_csrf_isolation_and_disconnect(
    caplog: pytest.LogCaptureFixture,
) -> None:
    token_exchange_calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal token_exchange_calls
        if request.url.path == "/login/oauth/access_token":
            token_exchange_calls += 1
            return httpx.Response(
                200,
                json={"access_token": "gho_secret_123", "token_type": "bearer", "scope": "read:user repo"},
            )
        if request.url.path == "/user":
            assert request.headers["Authorization"] == "Bearer gho_secret_123"
            return httpx.Response(200, json={"id": 42, "login": "octo-dev4"})
        return httpx.Response(404)

    store, owner, other, user_box, settings, client = _make_mock_app(handler)

    # Open redirect rejected
    assert client.get("/github/connect?redirect_to=https://evil.example/steal").status_code == 400

    # Relative safe redirect accepted; initiate connect as authenticated owner
    conn_res = client.get("/github/connect?redirect_to=/workspace")
    assert conn_res.status_code == 200
    state = parse_qs(urlparse(conn_res.json()["authorization_url"]).query)["state"][0]
    saved_cookie = conn_res.cookies.get(settings.github_oauth_state_cookie_name)
    assert saved_cookie is not None

    # Invalid JWT signature on cookie rejected and cookie cleared
    tampered_sig = f"{saved_cookie[:-4]}XXXX"
    _set_state_cookie(client, settings.github_oauth_state_cookie_name, tampered_sig)
    bad_sig_res = client.get(f"/github/callback?code=abc&state={state}", follow_redirects=False)
    assert bad_sig_res.status_code == 400
    assert "Max-Age=0" in bad_sig_res.headers.get("set-cookie", "")
    assert token_exchange_calls == 0

    # Tampered state rejected and cookie cleared (cross-user CSRF defense)
    _set_state_cookie(client, settings.github_oauth_state_cookie_name, saved_cookie)
    mismatch_res = client.get("/github/callback?code=abc&state=wrong-state", follow_redirects=False)
    assert mismatch_res.status_code == 400
    assert "Max-Age=0" in mismatch_res.headers.get("set-cookie", "")
    assert token_exchange_calls == 0

    # Fresh connect for owner; cross-user attacker state rejected against owner's cookie
    client.cookies.clear()
    owner_conn = client.get("/github/connect?redirect_to=/workspace")
    owner_state = parse_qs(urlparse(owner_conn.json()["authorization_url"]).query)["state"][0]
    owner_cookie = owner_conn.cookies.get(settings.github_oauth_state_cookie_name)
    assert owner_cookie is not None

    user_box["user"] = other
    other_conn = client.get("/github/connect")
    other_state = parse_qs(urlparse(other_conn.json()["authorization_url"]).query)["state"][0]

    # Victim browser has owner_cookie, attacker tricks victim into visiting callback with other_state
    _set_state_cookie(client, settings.github_oauth_state_cookie_name, owner_cookie)
    csrf_res = client.get(f"/github/callback?code=abc&state={other_state}", follow_redirects=False)
    assert csrf_res.status_code == 400
    assert "Max-Age=0" in csrf_res.headers.get("set-cookie", "")

    # Valid owner callback succeeds WITHOUT Bearer authentication (top-level browser redirect)
    _set_state_cookie(client, settings.github_oauth_state_cookie_name, owner_cookie)
    user_box["user"] = None
    cb = client.get(f"/github/callback?code=valid-code&state={owner_state}", follow_redirects=False)
    assert cb.status_code == 302
    assert cb.headers["location"] == "http://localhost:5173/workspace"
    assert "Max-Age=0" in cb.headers.get("set-cookie", "")
    assert "gho_secret_123" not in cb.headers["location"]
    assert token_exchange_calls == 1

    # Replayed OAuth transaction rejected even if cookie is re-submitted manually
    _set_state_cookie(client, settings.github_oauth_state_cookie_name, owner_cookie)
    replay_res = client.get(
        f"/github/callback?code=valid-code&state={owner_state}",
        follow_redirects=False,
    )
    assert replay_res.status_code == 400
    assert "consumed" in replay_res.json()["detail"].lower()
    assert "Max-Age=0" in replay_res.headers.get("set-cookie", "")
    assert token_exchange_calls == 1
    client.cookies.clear()

    # Re-authenticated status never leaks access token
    user_box["user"] = owner
    status_res = client.get("/github/connection")
    assert status_res.status_code == 200
    body = status_res.json()
    assert body["connected"] is True
    assert body["github_login"] == "octo-dev4"
    assert "gho_secret_123" not in json.dumps(body)
    assert store.get_github_connection(owner.id).access_token_encrypted != "gho_secret_123"

    # Logs must never contain sensitive secrets or tokens
    assert "gho_secret_123" not in caplog.text
    assert settings.github_client_secret not in caplog.text
    assert "valid-code" not in caplog.text

    # Disconnect
    del_res = client.delete("/github/connection")
    assert del_res.status_code == 200
    assert del_res.json()["disconnected"] is True
    assert client.get("/github/connection").json()["connected"] is False


def test_github_oauth_url_default_callback_and_settings_bridge() -> None:
    app_settings = Settings(
        _env_file=None,
        postgres_password="local_dev_password",
        github_client_id="gh-app-client-id",
        github_client_secret="gh-app-client-secret",
        github_token_encryption_key=TokenCrypto.generate_key(),
        jwt_secret_key="a-very-strong-jwt-secret-key-at-least-32-chars",
        cookie_samesite="strict",
    )
    assert app_settings.github_redirect_uri == "http://localhost:8000/github/callback"
    assert app_settings.github_oauth_scopes == "read:user repo"

    d4_settings = Developer4Settings.from_app_settings(app_settings)
    assert d4_settings.github_redirect_uri == "http://localhost:8000/github/callback"
    assert d4_settings.github_client_id == "gh-app-client-id"

    with pytest.raises(ValueError, match="fragment"):
        Settings(
            _env_file=None,
            postgres_password="local_dev_password",
            github_client_id="id",
            github_client_secret="sec",
            github_redirect_uri="http://localhost:8000/github/callback#frag",
        ).require_github_oauth_config()

    captured_exchange_body: dict[str, list[str]] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/login/oauth/access_token":
            captured_exchange_body.update(parse_qs(request.content.decode("utf-8")))
            return httpx.Response(
                200,
                json={"access_token": "gho_pkce_verified", "token_type": "bearer", "scope": "read:user,repo"},
            )
        if request.url.path == "/user":
            return httpx.Response(200, json={"id": 9001, "login": "pkce-user"})
        return httpx.Response(404)

    store = InMemoryWorkspaceStore(rbac_active=True)
    owner = store.seed_user(name="Owner", email="owner@example.com")
    user_box = {"user": owner}
    app = build_d4_test_app(store, user_box, d4_settings, github_router)
    app.dependency_overrides[get_github_client] = lambda: GitHubClient(
        d4_settings, transport=httpx.MockTransport(handler)
    )
    client = TestClient(app)

    # Unauthenticated access rejected on connect, status, and disconnect
    user_box["user"] = None
    assert client.get("/github/connect").status_code == 401
    assert client.get("/github/connection").status_code == 401
    assert client.delete("/github/connection").status_code == 401

    user_box["user"] = owner
    assert client.get("/github/connection").json()["connected"] is False

    conn_res = client.get("/github/connect")
    assert conn_res.status_code == 200
    auth_url = conn_res.json()["authorization_url"]
    parsed = urlparse(auth_url)
    assert f"{parsed.scheme}://{parsed.netloc}{parsed.path}" == "https://github.com/login/oauth/authorize"
    query = parse_qs(parsed.query)
    assert query["client_id"] == ["gh-app-client-id"]
    assert query["redirect_uri"] == ["http://localhost:8000/github/callback"]
    assert query["scope"] == ["read:user repo"]
    assert query["code_challenge_method"] == ["S256"]
    assert len(query["code_challenge"][0]) >= 43
    assert len(query["state"][0]) >= 32

    # PKCE verifier must never be exposed to frontend JSON or state cookie JWT
    raw_cookie = client.cookies.get(d4_settings.github_oauth_state_cookie_name)
    assert raw_cookie is not None
    cookie_claims = jwt.decode(
        raw_cookie,
        d4_settings.require_jwt_secret(),
        algorithms=[d4_settings.jwt_algorithm],
    )
    assert "code_verifier" not in cookie_claims
    assert "code_verifier" not in conn_res.text

    tx = store.get_github_oauth_transaction(cookie_claims["jti"])
    assert tx is not None
    assert "[REDACTED]" in repr(tx)
    assert tx.code_verifier not in repr(tx)

    set_cookie = conn_res.headers.get("set-cookie", "")
    assert "github_oauth_state=" in set_cookie
    assert "HttpOnly" in set_cookie
    assert "Path=/github/callback" in set_cookie
    # Top-level GET callback must keep SameSite=Lax even if cookie_samesite='strict'
    assert "samesite=lax" in set_cookie.lower()

    # Complete callback without Bearer token
    state = query["state"][0]
    user_box["user"] = None
    cb = client.get(f"/github/callback?code=gh-code-123&state={state}", follow_redirects=False)
    assert cb.status_code == 302
    assert cb.headers["location"] == "http://localhost:5173/dashboard"
    assert "Max-Age=0" in cb.headers.get("set-cookie", "")
    assert captured_exchange_body["client_id"] == ["gh-app-client-id"]
    assert captured_exchange_body["client_secret"] == ["gh-app-client-secret"]
    assert captured_exchange_body["code"] == ["gh-code-123"]
    assert captured_exchange_body["redirect_uri"] == ["http://localhost:8000/github/callback"]
    assert captured_exchange_body["code_verifier"] == [tx.code_verifier]

    # Idempotent disconnect + subsequent repo access rejected
    user_box["user"] = owner
    assert client.delete("/github/connection").json() == {"disconnected": True}
    assert client.delete("/github/connection").json() == {"disconnected": False}
    assert client.get("/github/repositories").status_code == 401


def test_github_oauth_invalid_pkce_verifier_rejected_before_token_exchange() -> None:
    github_calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal github_calls
        github_calls += 1
        return httpx.Response(500)

    store, owner, _other, _user_box, settings, client = _make_mock_app(handler)
    conn_res = client.get("/github/connect")
    assert conn_res.status_code == 200
    state = parse_qs(urlparse(conn_res.json()["authorization_url"]).query)["state"][0]
    raw_cookie = client.cookies.get(settings.github_oauth_state_cookie_name)
    assert raw_cookie is not None
    claims = jwt.decode(
        raw_cookie,
        settings.require_jwt_secret(),
        algorithms=[settings.jwt_algorithm],
    )
    tx = store.get_github_oauth_transaction(claims["jti"])
    assert tx is not None

    # Corrupt stored PKCE verifier -> rejected cleanly with cookie cleanup and zero GitHub calls
    tx.code_verifier = "tampered-short-verifier"
    res = client.get(f"/github/callback?code=c1&state={state}", follow_redirects=False)
    assert res.status_code == 400
    assert "pkce" in res.json()["detail"].lower()
    assert "Max-Age=0" in res.headers.get("set-cookie", "")
    assert github_calls == 0

    # Also reject well-formed verifier that mismatches code_challenge
    conn_res2 = client.get("/github/connect")
    state2 = parse_qs(urlparse(conn_res2.json()["authorization_url"]).query)["state"][0]
    raw_cookie2 = client.cookies.get(settings.github_oauth_state_cookie_name)
    assert raw_cookie2 is not None
    claims2 = jwt.decode(
        raw_cookie2,
        settings.require_jwt_secret(),
        algorithms=[settings.jwt_algorithm],
    )
    tx2 = store.get_github_oauth_transaction(claims2["jti"])
    assert tx2 is not None
    tx2.code_verifier = "A" * 64
    res2 = client.get(f"/github/callback?code=c2&state={state2}", follow_redirects=False)
    assert res2.status_code == 400
    assert "pkce" in res2.json()["detail"].lower()
    assert "Max-Age=0" in res2.headers.get("set-cookie", "")
    assert github_calls == 0


def test_github_oauth_missing_config_expired_state_failures_and_redaction() -> None:
    github_calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal github_calls
        github_calls += 1
        if request.url.path == "/login/oauth/access_token":
            return httpx.Response(
                200,
                json={
                    "error": "bad_verification_code",
                    "error_description": "The code passed is incorrect or expired.",
                },
            )
        return httpx.Response(502, json={"message": "upstream failure"})

    # 1. Missing OAuth credentials / encryption key / JWT secret -> 503 without calling GitHub
    for bad_overrides in (
        {"github_client_id": None},
        {"github_client_secret": None},
        {"github_token_encryption_key": None},
        {"github_token_encryption_key": "invalid-fernet-key"},
        {"jwt_secret_key": "too-short"},
    ):
        store = InMemoryWorkspaceStore(rbac_active=True)
        owner = store.seed_user(name="Owner", email="owner@example.com")
        bad_settings = make_test_settings(**bad_overrides)
        bad_app = build_d4_test_app(store, {"user": owner}, bad_settings, github_router)
        bad_app.dependency_overrides[get_github_client] = lambda s=bad_settings: GitHubClient(
            s, transport=httpx.MockTransport(handler)
        )
        bad_client = TestClient(bad_app)
        res = bad_client.get("/github/connect")
        assert res.status_code == 503
        assert "test-gh-client-secret" not in res.text
        assert github_calls == 0

    # 2. Expired / missing / declined / failed callback clears state cookie cleanly
    store = InMemoryWorkspaceStore(rbac_active=True)
    owner = store.seed_user(name="Owner", email="owner@example.com")
    other = store.seed_user(name="Other", email="other@example.com")
    user_box = {"user": owner}
    settings = make_test_settings()
    app = build_d4_test_app(store, user_box, settings, github_router)
    app.dependency_overrides[get_github_client] = lambda: GitHubClient(
        settings, transport=httpx.MockTransport(handler)
    )
    client = TestClient(app)

    # Missing state cookie
    missing_cookie_res = client.get("/github/callback?code=c1&state=s1", follow_redirects=False)
    assert missing_cookie_res.status_code == 400
    assert "Max-Age=0" in missing_cookie_res.headers.get("set-cookie", "")

    # Declined authorization on GitHub (?error=access_denied) clears cookie and invalidates tx
    conn_res = client.get("/github/connect")
    assert conn_res.status_code == 200
    declined_state = parse_qs(urlparse(conn_res.json()["authorization_url"]).query)["state"][0]
    declined_cookie = conn_res.cookies.get(settings.github_oauth_state_cookie_name)
    assert declined_cookie is not None
    denied_res = client.get("/github/callback?error=access_denied", follow_redirects=False)
    assert denied_res.status_code == 400
    assert "Max-Age=0" in denied_res.headers.get("set-cookie", "")
    assert github_calls == 0

    # Declined transaction cannot be replayed afterward
    _set_state_cookie(client, settings.github_oauth_state_cookie_name, declined_cookie)
    replay_declined = client.get(
        f"/github/callback?code=c1&state={declined_state}",
        follow_redirects=False,
    )
    assert replay_declined.status_code == 400
    assert "consumed" in replay_declined.json()["detail"].lower()
    assert github_calls == 0
    client.cookies.clear()

    # Expired state JWT rejected (400) and cookie cleared
    expired_jwt = jwt.encode(
        {
            "sub": str(owner.id),
            "jti": "expired-jti",
            "state": "expected-state",
            "code_challenge": "challenge-value",
            "redirect_to": "http://localhost:5173/dashboard",
            "type": "github_oauth_state",
            "iat": datetime.now(UTC) - timedelta(minutes=20),
            "exp": datetime.now(UTC) - timedelta(minutes=5),
        },
        settings.require_jwt_secret(),
        algorithm=settings.jwt_algorithm,
    )
    client.cookies.set(
        settings.github_oauth_state_cookie_name,
        expired_jwt,
        path="/github/callback",
    )
    expired_res = client.get(
        "/github/callback?code=c1&state=expected-state",
        follow_redirects=False,
    )
    assert expired_res.status_code == 400
    assert "expired" in expired_res.json()["detail"].lower()
    assert "Max-Age=0" in expired_res.headers.get("set-cookie", "")
    client.cookies.clear()

    # Failed GitHub code exchange -> 401 without exposing client_secret or code
    conn_res2 = client.get("/github/connect")
    state2 = parse_qs(urlparse(conn_res2.json()["authorization_url"]).query)["state"][0]
    bad_code_res = client.get(
        f"/github/callback?code=bad-code-secret&state={state2}",
        follow_redirects=False,
    )
    assert bad_code_res.status_code == 401
    assert "Max-Age=0" in bad_code_res.headers.get("set-cookie", "")
    assert settings.github_client_secret not in bad_code_res.text
    assert "bad-code-secret" not in bad_code_res.text

    # Corrupted / wrong-key stored token returns 401 without leaking ciphertext
    store.upsert_github_connection(
        user_id=owner.id,
        github_user_id=555,
        github_login="broken-key-user",
        access_token_encrypted="gAAAAABcorruptedciphertextpayload",
        scopes=["read:user"],
    )
    decrypt_fail_res = client.get("/github/repositories")
    assert decrypt_fail_res.status_code == 401
    assert "corruptedciphertextpayload" not in decrypt_fail_res.text

    # Duplicate github_user_id across distinct CodeSpace users returns 409 Conflict & clears cookie
    def ok_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/login/oauth/access_token":
            return httpx.Response(200, json={"access_token": "gho_other", "scope": "read:user"})
        if request.url.path == "/user":
            return httpx.Response(200, json={"id": 555, "login": "broken-key-user"})
        return httpx.Response(404)

    app.dependency_overrides[get_github_client] = lambda: GitHubClient(
        settings, transport=httpx.MockTransport(ok_handler)
    )
    user_box["user"] = other
    other_conn = client.get("/github/connect")
    other_state = parse_qs(urlparse(other_conn.json()["authorization_url"]).query)["state"][0]
    conflict_res = client.get(
        f"/github/callback?code=c2&state={other_state}",
        follow_redirects=False,
    )
    assert conflict_res.status_code == 409
    assert "Max-Age=0" in conflict_res.headers.get("set-cookie", "")
    assert "gho_other" not in conflict_res.text

    # Upstream network error on token exchange returns 502 and clears state cookie
    def timeout_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectTimeout("timed out", request=request)

    app.dependency_overrides[get_github_client] = lambda: GitHubClient(
        settings, transport=httpx.MockTransport(timeout_handler)
    )
    timeout_conn = client.get("/github/connect")
    timeout_state = parse_qs(urlparse(timeout_conn.json()["authorization_url"]).query)["state"][0]
    timeout_res = client.get(
        f"/github/callback?code=secret-auth-code&state={timeout_state}",
        follow_redirects=False,
    )
    assert timeout_res.status_code == 502
    assert "Max-Age=0" in timeout_res.headers.get("set-cookie", "")
    assert "secret-auth-code" not in timeout_res.text
    assert settings.github_client_secret not in timeout_res.text


def test_env_example_contains_placeholder_github_oauth_variables() -> None:
    from pathlib import Path

    env_example = (Path(__file__).resolve().parents[1] / ".env.example").read_text(encoding="utf-8")
    for key in (
        "GITHUB_CLIENT_ID=",
        "GITHUB_CLIENT_SECRET=",
        "GITHUB_REDIRECT_URI=http://localhost:8000/github/callback",
        "GITHUB_OAUTH_SCOPES=read:user repo",
        "GITHUB_TOKEN_ENCRYPTION_KEY=",
        "JWT_SECRET_KEY=",
        "FRONTEND_URL=http://localhost:5173",
    ):
        assert key in env_example
    for forbidden_prefix in ("ghp_", "gho_", "github_pat_", "gAAAA"):
        assert forbidden_prefix not in env_example


def test_github_discovery_pagination_rate_limit_and_retries() -> None:
    calls = {"repos": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/login/oauth/access_token":
            return httpx.Response(200, json={"access_token": "gho_tok", "scope": "repo"})
        if request.url.path == "/user":
            return httpx.Response(200, json={"id": 1, "login": "octo"})
        if request.url.path == "/user/repos":
            calls["repos"] += 1
            if calls["repos"] == 1:
                return httpx.Response(503, json={"message": "transient"})
            if request.url.params.get("page") == "2":
                return httpx.Response(
                    429,
                    headers={"Retry-After": "60"},
                    json={"message": "rate limit"},
                )
            return httpx.Response(
                200,
                headers={"Link": '<https://api.github.com/user/repos?page=2>; rel="next"'},
                json=[
                    {
                        "id": 100,
                        "name": "demo",
                        "full_name": "octo/demo",
                        "owner": {"login": "octo"},
                        "private": True,
                        "default_branch": "main",
                        "html_url": "https://github.com/octo/demo",
                        "description": "Demo repo",
                    }
                ],
            )
        if request.url.path == "/repos/octo/demo/branches":
            return httpx.Response(
                200,
                json=[{"name": "main", "commit": {"sha": "sha1"}, "protected": True}],
            )
        if request.url.path == "/repos/octo/revoked/branches":
            return httpx.Response(401, json={"message": "Bad credentials"})
        return httpx.Response(404)

    _store, _owner, _other, _ub, _s, client = _make_mock_app(handler)
    _connect_owner_github(client)

    # First call succeeds after transient 503 retry
    repos_res = client.get("/github/repositories?page=1&per_page=10")
    assert repos_res.status_code == 200
    assert repos_res.json()["has_next"] is True
    assert repos_res.json()["items"][0]["full_name"] == "octo/demo"

    # Rate limit mapped to 429 + Retry-After
    rl_res = client.get("/github/repositories?page=2")
    assert rl_res.status_code == 429
    assert rl_res.headers["retry-after"] == "60"

    # Branches
    br_res = client.get("/github/repositories/octo/demo/branches")
    assert br_res.status_code == 200
    assert br_res.json()[0]["name"] == "main"

    # Revoked token mapped to 401
    assert client.get("/github/repositories/octo/revoked/branches").status_code == 401


def test_github_import_security_and_rollback() -> None:
    blobs = {
        "b1": base64.b64encode(b"print('hello')\n").decode(),
        "bin": base64.b64encode(b"\x89PNG\x00\x01\xff").decode(),
    }

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/login/oauth/access_token":
            return httpx.Response(200, json={"access_token": "gho_imp", "scope": "repo"})
        if path == "/user":
            return httpx.Response(200, json={"id": 1, "login": "octo"})
        if path == "/repos/octo/good":
            return httpx.Response(
                200,
                json={
                    "id": 200,
                    "name": "good",
                    "full_name": "octo/good",
                    "owner": {"login": "octo"},
                    "private": False,
                    "default_branch": "main",
                    "html_url": "https://github.com/octo/good",
                },
            )
        if path == "/repos/octo/good/branches/main":
            return httpx.Response(200, json={"commit": {"sha": "commit-1"}})
        if path == "/repos/octo/good/git/trees/commit-1":
            return httpx.Response(
                200,
                json={
                    "truncated": False,
                    "tree": [
                        {"path": "src", "mode": "040000", "type": "tree", "sha": "t1", "size": 0},
                        {"path": "src/main.py", "mode": "100644", "type": "blob", "sha": "b1", "size": 15},
                        {"path": "logo.png", "mode": "100644", "type": "blob", "sha": "bin", "size": 7},
                    ],
                },
            )
        if path.startswith("/repos/octo/good/git/blobs/"):
            sha = path.rsplit("/", 1)[-1]
            return httpx.Response(200, json={"encoding": "base64", "content": blobs[sha]})
        if path == "/repos/octo/symlink":
            return httpx.Response(
                200,
                json={
                    "id": 201,
                    "name": "symlink",
                    "full_name": "octo/symlink",
                    "owner": {"login": "octo"},
                    "private": False,
                    "default_branch": "main",
                    "html_url": "https://github.com/octo/symlink",
                },
            )
        if path == "/repos/octo/symlink/branches/main":
            return httpx.Response(200, json={"commit": {"sha": "commit-sym"}})
        if path == "/repos/octo/symlink/git/trees/commit-sym":
            return httpx.Response(
                200,
                json={
                    "truncated": False,
                    "tree": [
                        {"path": "badlink", "mode": "120000", "type": "blob", "sha": "b1", "size": 5},
                    ],
                },
            )
        return httpx.Response(404)

    store, _owner, _other, _ub, _s, client = _make_mock_app(handler)
    _connect_owner_github(client)

    # Good import skips binary logo.png cleanly
    imp_res = client.post("/projects/github/import", json={"owner": "octo", "repo": "good"})
    assert imp_res.status_code == 201
    data = imp_res.json()
    assert data["imported_files"] == 1
    assert data["skipped_files"] == ["logo.png"]
    pid = data["project_id"]
    assert store.get_file_by_path(pid, "src/main.py").content == "print('hello')\n"
    assert store.get_repository_link(pid).last_synced_sha == "commit-1"

    # Symlink repo rejected without creating partial project
    project_count_before = len(store.projects)
    sym_res = client.post("/projects/github/import", json={"owner": "octo", "repo": "symlink"})
    assert sym_res.status_code == 400
    assert len(store.projects) == project_count_before


def test_github_push_and_pull_sync_and_conflict_handling(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    remote_state: dict[str, Any] = {
        "head_sha": "sha-1",
        "trees": {
            "sha-1": [
                {"path": "app.py", "mode": "100644", "type": "blob", "sha": "b_app1", "size": 10},
            ],
            "sha-2": [
                {"path": "app.py", "mode": "100644", "type": "blob", "sha": "b_app2", "size": 12},
                {"path": "new.py", "mode": "100644", "type": "blob", "sha": "b_new", "size": 8},
            ],
        },
        "blobs": {
            "b_app1": base64.b64encode(b"v = 1\n").decode(),
            "b_app2": base64.b64encode(b"v = 2\n").decode(),
            "b_new": base64.b64encode(b"x = 9\n").decode(),
        },
    }

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/login/oauth/access_token":
            return httpx.Response(200, json={"access_token": "gho_sync", "scope": "repo"})
        if path == "/user":
            return httpx.Response(200, json={"id": 1, "login": "octo"})
        if path == "/repos/octo/sync":
            return httpx.Response(
                200,
                json={
                    "id": 300,
                    "name": "sync",
                    "full_name": "octo/sync",
                    "owner": {"login": "octo"},
                    "private": False,
                    "default_branch": "main",
                    "html_url": "https://github.com/octo/sync",
                },
            )
        if path == "/repos/octo/sync/branches/main":
            return httpx.Response(200, json={"commit": {"sha": remote_state["head_sha"]}})
        if path.startswith("/repos/octo/sync/git/trees/"):
            sha = path.rsplit("/", 1)[-1]
            return httpx.Response(200, json={"truncated": False, "tree": remote_state["trees"][sha]})
        if path.startswith("/repos/octo/sync/git/blobs/") and request.method == "GET":
            sha = path.rsplit("/", 1)[-1]
            return httpx.Response(200, json={"encoding": "base64", "content": remote_state["blobs"][sha]})
        if path == "/repos/octo/sync/git/blobs" and request.method == "POST":
            return httpx.Response(201, json={"sha": "b_pushed"})
        if path == "/repos/octo/sync/git/trees" and request.method == "POST":
            return httpx.Response(201, json={"sha": "tree_pushed"})
        if path == "/repos/octo/sync/git/commits" and request.method == "POST":
            return httpx.Response(201, json={"sha": "sha-pushed"})
        if path == "/repos/octo/sync/git/refs/heads/main" and request.method == "PATCH":
            remote_state["head_sha"] = "sha-pushed"
            return httpx.Response(200, json={"object": {"sha": "sha-pushed"}})
        return httpx.Response(404)

    store, owner, other, user_box, _s, client = _make_mock_app(handler)
    _connect_owner_github(client)

    imp = client.post("/projects/github/import", json={"owner": "octo", "repo": "sync"}).json()
    pid = imp["project_id"]

    # Collaborator (editor) cannot push using owner's GitHub connection
    store.upsert_member(project_id=pid, user_id=other.id, role=ProjectRole.EDITOR, invited_by=owner.id)
    user_box["user"] = other
    assert (
        client.post(f"/projects/{pid}/github/push", json={"commit_message": "stolen"}).status_code
        == 403
    )

    # Owner edits locally and pushes cleanly
    user_box["user"] = owner
    app_file = store.get_file_by_path(pid, "app.py")
    store.update_file(project_id=pid, file_id=app_file.id, content="v = local\n", update_content=True)
    push_res = client.post(f"/projects/{pid}/github/push", json={"commit_message": "local edit"})
    assert push_res.status_code == 200
    assert push_res.json()["commit_sha"] == "sha-pushed"

    # Simulate remote advancing to sha-2 while local baseline was sha-pushed -> push fails 409
    remote_state["head_sha"] = "sha-2"
    push_conflict = client.post(f"/projects/{pid}/github/push", json={"commit_message": "stale"})
    assert push_conflict.status_code == 409

    # Reset baseline to sha-1 and modify app.py locally -> pull detects both-modified 409 conflict
    link = store.get_repository_link(pid)
    store.upsert_repository_link(
        project_id=pid,
        github_connection_id=link.github_connection_id,
        repository_id=link.repository_id,
        repository_full_name=link.repository_full_name,
        default_branch=link.default_branch,
        selected_branch=link.selected_branch,
        last_synced_sha="sha-1",
        sync_metadata={"file_hashes": {"app.py": store.get_file_by_path(pid, "app.py") and __import__("hashlib").sha256(b"v = 1\n").hexdigest()}},
    )
    pull_conflict = client.post(f"/projects/{pid}/github/pull")
    assert pull_conflict.status_code == 409
    assert "app.py" in pull_conflict.json()["conflict"]["conflicting_paths"]
    assert store.get_file_by_path(pid, "app.py").content == "v = local\n"  # untouched!

    # Reset local app.py back to base -> clean pull applies sha-2 and is idempotent on repeat
    store.update_file(project_id=pid, file_id=app_file.id, content="v = 1\n", update_content=True)
    pull_ok = client.post(f"/projects/{pid}/github/pull")
    assert pull_ok.status_code == 200
    assert pull_ok.json()["updated_files"] == 1
    assert pull_ok.json()["added_files"] == 1
    assert store.get_file_by_path(pid, "app.py").content == "v = 2\n"
    assert store.get_file_by_path(pid, "new.py").content == "x = 9\n"

    pull_repeat = client.post(f"/projects/{pid}/github/pull")
    assert pull_repeat.status_code == 200
    assert pull_repeat.json()["added_files"] == 0
    assert pull_repeat.json()["updated_files"] == 0

    # Concurrent user edit between initial list_files() and store.transaction() -> 409 conflict
    remote_state["head_sha"] = "sha-3"
    remote_state["trees"]["sha-3"] = [
        {"path": "app.py", "mode": "100644", "type": "blob", "sha": "blob-app-3", "size": 6},
        {"path": "new.py", "mode": "100644", "type": "blob", "sha": "b_new", "size": 8},
    ]
    remote_state["blobs"]["blob-app-3"] = base64.b64encode(b"v = 3\n").decode()

    orig_list_files = store.list_files
    bumped = {"done": False}

    def _list_files_then_concurrent_edit(project_id_arg: int):
        listed = orig_list_files(project_id_arg)
        if not bumped["done"]:
            bumped["done"] = True
            target = store.get_file_by_path(project_id_arg, "app.py")
            assert target is not None
            store.update_file(
                project_id=project_id_arg,
                file_id=target.id,
                content="v = concurrent-user-edit\n",
                update_content=True,
                expected_version=target.version,
            )
        return listed

    monkeypatch.setattr(store, "list_files", _list_files_then_concurrent_edit)
    race_pull = client.post(f"/projects/{pid}/github/pull")
    assert race_pull.status_code == 409
    assert store.get_file_by_path(pid, "app.py").content == "v = concurrent-user-edit\n"


def test_github_push_to_secondary_branch_tracks_per_branch_shas() -> None:
    store = InMemoryWorkspaceStore(rbac_active=True)
    owner = store.seed_user(name="Owner", email="owner@example.com")
    settings = make_test_settings()
    crypto = TokenCrypto(settings.github_token_encryption_key)
    conn = store.upsert_github_connection(
        user_id=owner.id,
        github_user_id=91,
        github_login="octo-branch",
        access_token_encrypted=crypto.encrypt("gho_branch_tok"),
        scopes=["repo"],
    )
    proj = store.create_project(name="BranchSync", description=None, owner_id=owner.id)
    store.create_file(
        project_id=proj.id,
        folder_id=None,
        name="app.py",
        file_path="app.py",
        language="python",
        content="print('main')\n",
    )
    store.upsert_repository_link(
        project_id=proj.id,
        github_connection_id=conn.id,
        repository_id=99,
        repository_full_name="octo/branchsync",
        default_branch="main",
        selected_branch="main",
        last_synced_sha="sha-main-1",
        sync_metadata={"file_hashes": {}},
    )

    branch_heads = {"main": "sha-main-1", "feature": "sha-feature-1"}
    commits_seen: list[dict[str, object]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/repos/octo/branchsync/branches/main":
            return httpx.Response(200, json={"commit": {"sha": branch_heads["main"]}})
        if path == "/repos/octo/branchsync/branches/feature":
            return httpx.Response(200, json={"commit": {"sha": branch_heads["feature"]}})
        if path == "/repos/octo/branchsync/git/blobs" and request.method == "POST":
            return httpx.Response(201, json={"sha": "blob-1"})
        if path == "/repos/octo/branchsync/git/trees" and request.method == "POST":
            return httpx.Response(201, json={"sha": "tree-1"})
        if path == "/repos/octo/branchsync/git/commits" and request.method == "POST":
            body = json.loads(request.content.decode("utf-8"))
            commits_seen.append(body)
            new_sha = f"commit-{len(commits_seen)}"
            return httpx.Response(201, json={"sha": new_sha})
        if path == "/repos/octo/branchsync/git/refs/heads/feature" and request.method == "PATCH":
            body = json.loads(request.content.decode("utf-8"))
            branch_heads["feature"] = body["sha"]
            return httpx.Response(200, json={"object": {"sha": body["sha"]}})
        if path == "/repos/octo/branchsync/git/refs/heads/main" and request.method == "PATCH":
            body = json.loads(request.content.decode("utf-8"))
            branch_heads["main"] = body["sha"]
            return httpx.Response(200, json={"object": {"sha": body["sha"]}})
        return httpx.Response(404)

    user_box = {"user": owner}
    app = build_d4_test_app(store, user_box, settings, github_router)
    app.dependency_overrides[get_github_client] = lambda: GitHubClient(
        settings, transport=httpx.MockTransport(handler)
    )
    client = TestClient(app)

    # 1. Push to secondary branch 'feature' whose HEAD is sha-feature-1 != main's sha-main-1
    res_feat = client.post(
        f"/projects/{proj.id}/github/push",
        json={"commit_message": "push to feature", "branch": "feature"},
    )
    assert res_feat.status_code == 200, res_feat.text
    assert res_feat.json()["branch"] == "feature"
    assert commits_seen[-1]["parents"] == ["sha-feature-1"]

    # 2. If 'feature' advances externally, next push to 'feature' fails 409
    branch_heads["feature"] = "sha-feature-external"
    res_feat_conflict = client.post(
        f"/projects/{proj.id}/github/push",
        json={"commit_message": "stale feature push", "branch": "feature"},
    )
    assert res_feat_conflict.status_code == 409

    # 3. Switching back to 'main' still at tracked sha-main-1 succeeds cleanly
    file_obj = store.get_file_by_path(proj.id, "app.py")
    assert file_obj is not None
    store.update_file(project_id=proj.id, file_id=file_obj.id, content="print('v2')\n", update_content=True)
    res_main = client.post(
        f"/projects/{proj.id}/github/push",
        json={"commit_message": "push back to main", "branch": "main"},
    )
    assert res_main.status_code == 200, res_main.text
    assert commits_seen[-1]["parents"] == ["sha-main-1"]


def test_github_branch_creation_and_error_cases(caplog: pytest.LogCaptureFixture) -> None:
    sha_main = "a" * 40
    sha_dev = "b" * 40
    sha_commit = "c" * 40
    sha_missing = "d" * 40

    branches: dict[str, dict[str, Any]] = {
        "main": {"sha": sha_main, "protected": True},
        "develop": {"sha": sha_dev, "protected": False},
    }
    repo_permissions: dict[str, bool] = {"admin": False, "maintain": False, "push": True, "pull": True}
    created_refs: list[dict[str, str]] = []
    upstream_mode: dict[str, str | None] = {"force": None}

    def handler(request: httpx.Request) -> httpx.Response:
        if upstream_mode["force"] == "timeout":
            raise httpx.ConnectTimeout("timed out", request=request)
        if upstream_mode["force"] == "rate_limit":
            return httpx.Response(429, headers={"Retry-After": "45"}, json={"message": "rate limit"})
        if upstream_mode["force"] == "forbidden":
            return httpx.Response(403, json={"message": "Resource not accessible by integration"})

        path = request.url.path
        if path == "/login/oauth/access_token":
            return httpx.Response(200, json={"access_token": "gho_branch_tok", "scope": "read:user repo"})
        if path == "/user":
            return httpx.Response(200, json={"id": 101, "login": "branch-dev"})
        if path == "/repos/octo/demo" and request.method == "GET":
            return httpx.Response(
                200,
                json={
                    "id": 401,
                    "name": "demo",
                    "full_name": "octo/demo",
                    "owner": {"login": "octo"},
                    "private": True,
                    "default_branch": "main",
                    "html_url": "https://github.com/octo/demo",
                    "permissions": dict(repo_permissions),
                },
            )
        if path == "/repos/octo/readonly" and request.method == "GET":
            return httpx.Response(
                200,
                json={
                    "id": 402,
                    "name": "readonly",
                    "full_name": "octo/readonly",
                    "owner": {"login": "octo"},
                    "private": False,
                    "default_branch": "main",
                    "html_url": "https://github.com/octo/readonly",
                    "permissions": {"admin": False, "push": False, "pull": True},
                },
            )
        if path.startswith("/repos/octo/demo/branches/") and request.method == "GET":
            branch_name = path.split("/repos/octo/demo/branches/", 1)[1]
            info = branches.get(branch_name)
            if info is None:
                return httpx.Response(404, json={"message": "Branch not found"})
            return httpx.Response(
                200,
                json={"name": branch_name, "commit": {"sha": info["sha"]}, "protected": info["protected"]},
            )
        if path == f"/repos/octo/demo/commits/{sha_commit}" and request.method == "GET":
            return httpx.Response(200, json={"sha": sha_commit})
        if path == f"/repos/octo/demo/commits/{sha_missing}" and request.method == "GET":
            return httpx.Response(422, json={"message": f"No commit found for SHA: {sha_missing}"})
        if path == "/repos/octo/demo/git/refs" and request.method == "POST":
            body = json.loads(request.content.decode("utf-8"))
            created_refs.append(body)
            ref = body["ref"]
            branch_name = ref.removeprefix("refs/heads/")
            if branch_name in branches:
                return httpx.Response(422, json={"message": "Reference already exists"})
            branches[branch_name] = {"sha": body["sha"], "protected": False}
            return httpx.Response(201, json={"ref": ref, "object": {"sha": body["sha"], "type": "commit"}})
        return httpx.Response(404, json={"message": "Not Found"})

    store, owner, other, user_box, settings, client = _make_mock_app(handler)

    # Unauthenticated CodeSpace user -> 401
    user_box["user"] = None
    assert (
        client.post("/github/repositories/octo/demo/branches", json={"branch": "feature/unauth"}).status_code
        == 401
    )

    # Authenticated user without GitHub connection -> 401
    user_box["user"] = owner
    assert (
        client.post("/github/repositories/octo/demo/branches", json={"branch": "feature/no-conn"}).status_code
        == 401
    )

    # Connect owner's GitHub
    _connect_owner_github(client)

    # Other CodeSpace user cannot use owner's GitHub connection -> 401
    user_box["user"] = other
    assert (
        client.post("/github/repositories/octo/demo/branches", json={"branch": "feature/stolen"}).status_code
        == 401
    )
    user_box["user"] = owner

    # Invalid branch names and conflicting source parameters -> 422
    for invalid_payload in (
        {"branch": ""},
        {"branch": "   "},
        {"branch": "feature with space"},
        {"branch": "feature/../bad"},
        {"branch": "refs/heads/already-prefixed"},
        {"branch": "feature.lock"},
        {"branch": "-leading-dash"},
        {"branch": "feature//double"},
        {"branch": "HEAD"},
        {"branch": "valid-branch", "source_branch": "main", "source_sha": sha_commit},
        {"branch": "valid-branch", "source_sha": "not-a-hex-sha"},
    ):
        res = client.post("/github/repositories/octo/demo/branches", json=invalid_payload)
        assert res.status_code == 422

    # 1. Create branch from explicit source_branch
    res_from_branch = client.post(
        "/github/repositories/octo/demo/branches",
        json={"branch": "feature/from-develop", "source_branch": "develop"},
    )
    assert res_from_branch.status_code == 201
    assert res_from_branch.json() == {
        "name": "feature/from-develop",
        "ref": "refs/heads/feature/from-develop",
        "commit_sha": sha_dev,
        "protected": False,
    }
    assert created_refs[-1] == {"ref": "refs/heads/feature/from-develop", "sha": sha_dev}

    # 2. Create branch defaulting to repository default_branch when source omitted
    res_default = client.post(
        "/github/repositories/octo/demo/branches",
        json={"branch": "feature/from-default"},
    )
    assert res_default.status_code == 201
    assert res_default.json()["commit_sha"] == sha_main

    # 3. Create branch from valid source_sha
    res_from_sha = client.post(
        "/github/repositories/octo/demo/branches",
        json={"branch": "feature/from-sha", "source_sha": sha_commit.upper()},
    )
    assert res_from_sha.status_code == 201
    assert res_from_sha.json()["commit_sha"] == sha_commit

    # 4. Duplicate branch fails with 409 Conflict without overwriting existing SHA
    dup_res = client.post(
        "/github/repositories/octo/demo/branches",
        json={"branch": "feature/from-develop", "source_sha": sha_commit},
    )
    assert dup_res.status_code == 409
    assert branches["feature/from-develop"]["sha"] == sha_dev

    # 5. Missing source branch -> 404
    missing_src_branch = client.post(
        "/github/repositories/octo/demo/branches",
        json={"branch": "feature/new", "source_branch": "nonexistent"},
    )
    assert missing_src_branch.status_code == 404

    # 6. Missing source commit SHA -> 404
    missing_sha = client.post(
        "/github/repositories/octo/demo/branches",
        json={"branch": "feature/new", "source_sha": sha_missing},
    )
    assert missing_sha.status_code == 404

    # 7. Insufficient GitHub permissions (repo permissions push=False and upstream 403) -> 403
    readonly_res = client.post(
        "/github/repositories/octo/readonly/branches",
        json={"branch": "feature/nope"},
    )
    assert readonly_res.status_code == 403

    upstream_mode["force"] = "forbidden"
    forbidden_res = client.post(
        "/github/repositories/octo/demo/branches",
        json={"branch": "feature/forbidden"},
    )
    assert forbidden_res.status_code == 403

    # 8. GitHub rate limit -> 429 with Retry-After
    upstream_mode["force"] = "rate_limit"
    rl_res = client.post(
        "/github/repositories/octo/demo/branches",
        json={"branch": "feature/ratelimit"},
    )
    assert rl_res.status_code == 429
    assert rl_res.headers["retry-after"] == "45"

    # 9. GitHub API timeout -> 502
    upstream_mode["force"] = "timeout"
    timeout_res = client.post(
        "/github/repositories/octo/demo/branches",
        json={"branch": "feature/timeout"},
    )
    assert timeout_res.status_code == 502
    upstream_mode["force"] = None

    assert "gho_branch_tok" not in caplog.text
    assert settings.github_client_secret not in caplog.text


def test_github_branch_deletion_and_security_cases(caplog: pytest.LogCaptureFixture) -> None:
    branches: dict[str, dict[str, Any]] = {
        "main": {"sha": "1" * 40, "protected": True},
        "release/protected": {"sha": "2" * 40, "protected": True},
        "topic-a": {"sha": "3" * 40, "protected": False},
        "feature/slash-branch": {"sha": "4" * 40, "protected": False},
        "feature/encoded-branch": {"sha": "5" * 40, "protected": False},
        "upstream-protected": {"sha": "6" * 40, "protected": False},
    }
    delete_calls: list[str] = []
    upstream_mode: dict[str, str | None] = {"force": None}

    def handler(request: httpx.Request) -> httpx.Response:
        if upstream_mode["force"] == "timeout":
            raise httpx.ConnectTimeout("timed out", request=request)
        if upstream_mode["force"] == "rate_limit":
            return httpx.Response(429, headers={"Retry-After": "30"}, json={"message": "rate limit"})

        path = request.url.path
        if path == "/login/oauth/access_token":
            return httpx.Response(200, json={"access_token": "gho_del_tok", "scope": "read:user repo"})
        if path == "/user":
            return httpx.Response(200, json={"id": 202, "login": "del-dev"})
        if path == "/repos/octo/demo" and request.method == "GET":
            return httpx.Response(
                200,
                json={
                    "id": 501,
                    "name": "demo",
                    "full_name": "octo/demo",
                    "owner": {"login": "octo"},
                    "private": True,
                    "default_branch": "main",
                    "html_url": "https://github.com/octo/demo",
                    "permissions": {"admin": False, "push": True, "pull": True},
                },
            )
        if path == "/repos/octo/readonly" and request.method == "GET":
            return httpx.Response(
                200,
                json={
                    "id": 502,
                    "name": "readonly",
                    "full_name": "octo/readonly",
                    "owner": {"login": "octo"},
                    "private": False,
                    "default_branch": "main",
                    "html_url": "https://github.com/octo/readonly",
                    "permissions": {"admin": False, "push": False, "pull": True},
                },
            )
        if path.startswith("/repos/octo/demo/branches/") and request.method == "GET":
            branch_name = path.split("/repos/octo/demo/branches/", 1)[1]
            info = branches.get(branch_name)
            if info is None:
                return httpx.Response(404, json={"message": "Branch not found"})
            return httpx.Response(
                200,
                json={"name": branch_name, "commit": {"sha": info["sha"]}, "protected": info["protected"]},
            )
        if path.startswith("/repos/octo/demo/git/refs/heads/") and request.method == "DELETE":
            branch_name = path.split("/repos/octo/demo/git/refs/heads/", 1)[1]
            delete_calls.append(branch_name)
            if branch_name == "upstream-protected":
                return httpx.Response(403, json={"message": "Cannot delete protected branch"})
            if branch_name not in branches:
                return httpx.Response(422, json={"message": "Reference does not exist"})
            branches.pop(branch_name)
            return httpx.Response(204)
        return httpx.Response(404, json={"message": "Not Found"})

    store, owner, other, user_box, settings, client = _make_mock_app(handler)

    # Unauthenticated CodeSpace user -> 401
    user_box["user"] = None
    assert client.delete("/github/repositories/octo/demo/branches/topic-a").status_code == 401

    # Missing GitHub connection -> 401
    user_box["user"] = owner
    assert client.delete("/github/repositories/octo/demo/branches/topic-a").status_code == 401

    _connect_owner_github(client)

    # Other CodeSpace user cannot delete using owner's GitHub connection -> 401
    user_box["user"] = other
    assert client.delete("/github/repositories/octo/demo/branches/topic-a").status_code == 401
    user_box["user"] = owner

    # Invalid branch names -> 422
    for invalid_branch in (
        "refs/heads/topic-a",
        "foo..bar",
        "feature%2F..%2Fescape",
        "topic-a.lock",
        "feature with space",
        "-bad",
    ):
        assert (
            client.delete(f"/github/repositories/octo/demo/branches/{invalid_branch}").status_code
            == 422
        )

    # Default branch deletion prohibited -> 403 (never reaches GitHub DELETE)
    default_del = client.delete("/github/repositories/octo/demo/branches/main")
    assert default_del.status_code == 403
    assert "default branch" in default_del.json()["detail"].lower()
    assert "main" in branches
    assert delete_calls == []

    # Protected branch blocked (pre-check protected=True and upstream 403) -> 403
    prot_del = client.delete("/github/repositories/octo/demo/branches/release/protected")
    assert prot_del.status_code == 403
    assert "protected" in prot_del.json()["detail"].lower()
    assert "release/protected" in branches
    assert delete_calls == []

    upstream_prot_del = client.delete("/github/repositories/octo/demo/branches/upstream-protected")
    assert upstream_prot_del.status_code == 403
    assert "upstream-protected" in branches

    # Insufficient GitHub repo permissions -> 403
    assert client.delete("/github/repositories/octo/readonly/branches/topic-a").status_code == 403

    # Missing branch -> 404
    assert client.delete("/github/repositories/octo/demo/branches/does-not-exist").status_code == 404

    # Delete simple non-default branch
    del_ok = client.delete("/github/repositories/octo/demo/branches/topic-a")
    assert del_ok.status_code == 200
    assert del_ok.json() == {
        "deleted": True,
        "branch": "topic-a",
        "repository_full_name": "octo/demo",
    }
    assert "topic-a" not in branches

    # Delete branch containing slashes (raw slash path and URL-encoded %2F)
    del_slash = client.delete("/github/repositories/octo/demo/branches/feature/slash-branch")
    assert del_slash.status_code == 200
    assert del_slash.json()["branch"] == "feature/slash-branch"
    assert "feature/slash-branch" not in branches

    del_encoded = client.delete("/github/repositories/octo/demo/branches/feature%2Fencoded-branch")
    assert del_encoded.status_code == 200
    assert del_encoded.json()["branch"] == "feature/encoded-branch"
    assert "feature/encoded-branch" not in branches

    # Rate limit -> 429 and timeout -> 502
    upstream_mode["force"] = "rate_limit"
    rl_del = client.delete("/github/repositories/octo/demo/branches/any-branch")
    assert rl_del.status_code == 429
    assert rl_del.headers["retry-after"] == "30"

    upstream_mode["force"] = "timeout"
    timeout_del = client.delete("/github/repositories/octo/demo/branches/any-branch")
    assert timeout_del.status_code == 502
    upstream_mode["force"] = None

    assert "gho_del_tok" not in caplog.text
    assert settings.github_client_secret not in caplog.text


def test_github_commit_history_pagination_filtering_and_errors(
    caplog: pytest.LogCaptureFixture,
) -> None:
    sha_1 = "1" * 40
    sha_2 = "2" * 40
    sha_3 = "3" * 40
    sha_dev = "4" * 40
    observed_params: list[dict[str, str]] = []
    upstream_mode: dict[str, str | None] = {"force": None}

    all_commits = [
        {
            "sha": sha_1,
            "html_url": f"https://github.com/octo/demo/commit/{sha_1}",
            "commit": {
                "message": "feat: add commit history endpoint\n\nFull body text",
                "author": {
                    "name": "Dev Four",
                    "email": "dev4@example.com",
                    "date": "2026-12-21T10:00:00Z",
                },
                "committer": {
                    "name": "GitHub",
                    "email": "noreply@github.com",
                    "date": "2026-12-21T10:00:00Z",
                },
            },
            "author": {
                "id": 77,
                "login": "octo-dev4",
                "avatar_url": "https://avatars.githubusercontent.com/u/77",
                "html_url": "https://github.com/octo-dev4",
            },
            "committer": None,
            "parents": [{"sha": sha_2}],
        },
        {
            "sha": sha_2,
            "html_url": f"https://github.com/octo/demo/commit/{sha_2}",
            "commit": {
                "message": "fix: handle missing github profile",
                "author": {
                    "name": "External Contributor",
                    "email": "ext@example.com",
                    "date": "2026-12-20T09:00:00Z",
                },
                "committer": {
                    "name": "External Contributor",
                    "email": "ext@example.com",
                    "date": "2026-12-20T09:00:00Z",
                },
            },
            "author": None,
            "committer": None,
            "parents": [{"sha": sha_3}],
        },
        {
            "sha": sha_3,
            "html_url": f"https://github.com/octo/demo/commit/{sha_3}",
            "commit": {
                "message": "chore: initial commit",
                "author": {"name": "Founder", "date": "2026-12-19T08:00:00Z"},
                "committer": {"name": "Founder", "date": "2026-12-19T08:00:00Z"},
            },
            "author": None,
            "committer": None,
            "parents": [],
        },
    ]

    def handler(request: httpx.Request) -> httpx.Response:
        if upstream_mode["force"] == "timeout":
            raise httpx.ConnectTimeout("timed out", request=request)
        if upstream_mode["force"] == "rate_limit":
            return httpx.Response(429, headers={"Retry-After": "90"}, json={"message": "rate limit"})
        if upstream_mode["force"] == "forbidden":
            return httpx.Response(403, json={"message": "Insufficient permissions"})

        path = request.url.path
        if path == "/login/oauth/access_token":
            return httpx.Response(200, json={"access_token": "gho_hist_tok", "scope": "read:user repo"})
        if path == "/user":
            return httpx.Response(200, json={"id": 303, "login": "hist-user"})
        if path == "/repos/octo/empty-200/commits":
            return httpx.Response(200, json=[])
        if path == "/repos/octo/empty-409/commits":
            return httpx.Response(409, json={"message": "Git Repository is empty."})
        if path == "/repos/octo/missing/commits":
            return httpx.Response(404, json={"message": "Not Found"})
        if path == "/repos/octo/demo/commits":
            params = dict(request.url.params)
            observed_params.append(params)
            sha_filter = params.get("sha")
            path_filter = params.get("path")
            page = int(params.get("page", "1"))
            per_page = int(params.get("per_page", "20"))

            if sha_filter == "develop" and path_filter == "src/main.py":
                filtered = [
                    {
                        **all_commits[0],
                        "sha": sha_dev,
                        "html_url": f"https://github.com/octo/demo/commit/{sha_dev}",
                        "commit": {**all_commits[0]["commit"], "message": "feat(develop): update src/main.py"},
                    }
                ]
            elif sha_filter == "develop":
                filtered = [
                    {
                        **all_commits[0],
                        "sha": sha_dev,
                        "html_url": f"https://github.com/octo/demo/commit/{sha_dev}",
                    }
                ]
            elif path_filter == "src/main.py":
                filtered = [all_commits[1]]
            else:
                filtered = all_commits

            start = (page - 1) * per_page
            end = start + per_page
            page_items = filtered[start:end]
            links: list[str] = []
            if end < len(filtered):
                links.append(f'<https://api.github.com/repos/octo/demo/commits?page={page + 1}>; rel="next"')
            if page > 1 and filtered:
                links.append(f'<https://api.github.com/repos/octo/demo/commits?page={page - 1}>; rel="prev"')
            headers = {"Link": ", ".join(links)} if links else {}
            return httpx.Response(200, headers=headers, json=page_items)
        return httpx.Response(404, json={"message": "Not Found"})

    store, owner, other, user_box, settings, client = _make_mock_app(handler)

    # Unauthorized CodeSpace user -> 401
    user_box["user"] = None
    assert client.get("/github/repositories/octo/demo/commits").status_code == 401

    # Missing GitHub connection -> 401
    user_box["user"] = owner
    assert client.get("/github/repositories/octo/demo/commits").status_code == 401

    _connect_owner_github(client)

    # Cross-user access prevented (other has no GitHub connection) -> 401
    user_box["user"] = other
    assert client.get("/github/repositories/octo/demo/commits").status_code == 401
    user_box["user"] = owner

    # Invalid pagination and filter query parameters -> 422
    for bad_query in (
        "page=0",
        "page=-1",
        "per_page=0",
        "per_page=101",
        "sha=../bad",
        "sha=bad%20branch",
        "path=../secret.py",
        "path=/etc/passwd",
        "path=src\\main.py",
    ):
        assert client.get(f"/github/repositories/octo/demo/commits?{bad_query}").status_code == 422

    # 1. Default full repository history (per_page defaults to 20)
    full_res = client.get("/github/repositories/octo/demo/commits")
    assert full_res.status_code == 200
    full_body = full_res.json()
    assert full_body["page"] == 1
    assert full_body["per_page"] == 20
    assert full_body["has_next"] is False
    assert full_body["has_previous"] is False
    assert full_body["next_page"] is None
    assert full_body["previous_page"] is None
    assert [c["sha"] for c in full_body["items"]] == [sha_1, sha_2, sha_3]
    assert full_body["items"][0]["short_sha"] == sha_1[:7]
    assert full_body["items"][0]["author_profile"]["login"] == "octo-dev4"
    assert full_body["items"][1]["author_profile"] is None
    assert full_body["items"][0]["parents"] == [sha_2]
    assert observed_params[-1] == {"page": "1", "per_page": "20"}

    # 2. Pagination without duplicates or missing records
    p1 = client.get("/github/repositories/octo/demo/commits?page=1&per_page=2")
    assert p1.status_code == 200
    assert [c["sha"] for c in p1.json()["items"]] == [sha_1, sha_2]
    assert p1.json()["has_next"] is True
    assert p1.json()["has_previous"] is False
    assert p1.json()["next_page"] == 2
    assert p1.json()["previous_page"] is None

    p2 = client.get("/github/repositories/octo/demo/commits?page=2&per_page=2")
    assert p2.status_code == 200
    assert [c["sha"] for c in p2.json()["items"]] == [sha_3]
    assert p2.json()["has_next"] is False
    assert p2.json()["has_previous"] is True
    assert p2.json()["next_page"] is None
    assert p2.json()["previous_page"] == 1

    # 3. Branch-filtered, file-filtered, and combined history
    branch_res = client.get("/github/repositories/octo/demo/commits?sha=develop")
    assert branch_res.status_code == 200
    assert branch_res.json()["sha"] == "develop"
    assert [c["sha"] for c in branch_res.json()["items"]] == [sha_dev]

    file_res = client.get("/github/repositories/octo/demo/commits?path=src/main.py")
    assert file_res.status_code == 200
    assert file_res.json()["path"] == "src/main.py"
    assert [c["sha"] for c in file_res.json()["items"]] == [sha_2]

    combo_res = client.get("/github/repositories/octo/demo/commits?sha=develop&path=src/main.py")
    assert combo_res.status_code == 200
    assert combo_res.json()["sha"] == "develop"
    assert combo_res.json()["path"] == "src/main.py"
    assert "update src/main.py" in combo_res.json()["items"][0]["message"]

    # 4. Empty repository history (both 200 [] and GitHub 409 "Git Repository is empty.")
    for empty_repo in ("empty-200", "empty-409"):
        empty_res = client.get(f"/github/repositories/octo/{empty_repo}/commits")
        assert empty_res.status_code == 200
        assert empty_res.json()["items"] == []
        assert empty_res.json()["has_next"] is False
        assert empty_res.json()["has_previous"] is False

    # 5. Missing repository -> 404
    assert client.get("/github/repositories/octo/missing/commits").status_code == 404

    # 6. Insufficient GitHub permissions -> 403, Rate limit -> 429, Timeout -> 502
    upstream_mode["force"] = "forbidden"
    assert client.get("/github/repositories/octo/demo/commits").status_code == 403

    upstream_mode["force"] = "rate_limit"
    rl_res = client.get("/github/repositories/octo/demo/commits")
    assert rl_res.status_code == 429
    assert rl_res.headers["retry-after"] == "90"

    upstream_mode["force"] = "timeout"
    assert client.get("/github/repositories/octo/demo/commits").status_code == 502
    upstream_mode["force"] = None

    assert "gho_hist_tok" not in full_res.text
    assert "gho_hist_tok" not in caplog.text
    assert settings.github_client_secret not in caplog.text


def test_github_commit_details_and_security_cases(
    caplog: pytest.LogCaptureFixture,
) -> None:
    from app.services.github_client import MAX_COMMIT_PATCH_CHARS

    sha_merge = "a1b2c3d4" + "0" * 32
    sha_sparse = "e5f60718" + "0" * 32
    sha_unknown_404 = "9" * 40
    sha_unknown_422 = "8" * 40
    huge_patch = "+" + ("x" * (MAX_COMMIT_PATCH_CHARS + 500))

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/login/oauth/access_token":
            return httpx.Response(200, json={"access_token": "gho_detail_tok", "scope": "read:user repo"})
        if path == "/user":
            return httpx.Response(200, json={"id": 404, "login": "detail-user"})
        if path == f"/repos/octo/demo/commits/{sha_merge}":
            return httpx.Response(
                200,
                json={
                    "sha": sha_merge,
                    "html_url": f"https://github.com/octo/demo/commit/{sha_merge}",
                    "commit": {
                        "message": "Merge pull request #12 from octo/feature\n\nAdds & refactors files",
                        "author": {
                            "name": "Alice",
                            "email": "alice@example.com",
                            "date": "2026-12-21T11:30:00Z",
                        },
                        "committer": {
                            "name": "Bob",
                            "email": "bob@example.com",
                            "date": "2026-12-21T11:35:00Z",
                        },
                    },
                    "author": {"id": 10, "login": "alice-gh", "html_url": "https://github.com/alice-gh"},
                    "committer": {"id": 11, "login": "bob-gh", "html_url": "https://github.com/bob-gh"},
                    "parents": [{"sha": "1" * 40}, {"sha": "2" * 40}],
                    "stats": {"total": 25, "additions": 15, "deletions": 10},
                    "files": [
                        {
                            "filename": "src/new.py",
                            "status": "added",
                            "additions": 10,
                            "deletions": 0,
                            "changes": 10,
                            "sha": "blob1",
                            "patch": "@@ -0,0 +1,10 @@\n+print('hi')",
                        },
                        {
                            "filename": "src/app.py",
                            "status": "modified",
                            "additions": 5,
                            "deletions": 3,
                            "changes": 8,
                            "sha": "blob2",
                            "patch": huge_patch,
                        },
                        {
                            "filename": "old.txt",
                            "status": "removed",
                            "additions": 0,
                            "deletions": 7,
                            "changes": 7,
                            "sha": "blob3",
                            "patch": None,
                        },
                        {
                            "filename": "docs/new-guide.md",
                            "previous_filename": "docs/old-guide.md",
                            "status": "renamed",
                            "additions": 0,
                            "deletions": 0,
                            "changes": 0,
                            "sha": "blob4",
                        },
                    ],
                },
            )
        if path == f"/repos/octo/demo/commits/{sha_sparse}":
            return httpx.Response(
                200,
                json={
                    "sha": sha_sparse,
                    "html_url": f"https://github.com/octo/demo/commit/{sha_sparse}",
                    "commit": {
                        "message": "chore: sparse metadata commit",
                        "author": None,
                        "committer": None,
                    },
                    "author": None,
                    "committer": None,
                    "parents": [],
                    "files": [],
                },
            )
        if path == "/repos/octo/demo/commits/feature/my-branch":
            return httpx.Response(
                200,
                json={
                    "sha": sha_sparse,
                    "html_url": f"https://github.com/octo/demo/commit/{sha_sparse}",
                    "commit": {"message": "branch head commit"},
                    "parents": [],
                    "files": [],
                },
            )
        if path == f"/repos/octo/demo/commits/{sha_unknown_422}":
            return httpx.Response(422, json={"message": f"No commit found for SHA: {sha_unknown_422}"})
        if path == f"/repos/octo/demo/commits/{sha_unknown_404}":
            return httpx.Response(404, json={"message": "Not Found"})
        return httpx.Response(404, json={"message": "Not Found"})

    store, owner, other, user_box, settings, client = _make_mock_app(handler)

    # Unauthorized CodeSpace user -> 401
    user_box["user"] = None
    assert client.get(f"/github/repositories/octo/demo/commits/{sha_merge}").status_code == 401

    user_box["user"] = owner
    _connect_owner_github(client)

    # Cross-user access prevented -> 401
    user_box["user"] = other
    assert client.get(f"/github/repositories/octo/demo/commits/{sha_merge}").status_code == 401
    user_box["user"] = owner

    # Invalid ref -> 422
    assert client.get("/github/repositories/octo/demo/commits/foo..bar").status_code == 422
    assert client.get("/github/repositories/octo/demo/commits/refs/heads/main").status_code == 422

    # 1. Merge commit details with multiple parents, all 4 file statuses, missing & truncated patches
    detail_res = client.get(f"/github/repositories/octo/demo/commits/{sha_merge}")
    assert detail_res.status_code == 200
    body = detail_res.json()
    assert body["sha"] == sha_merge
    assert body["short_sha"] == sha_merge[:7]
    assert "Adds & refactors files" in body["message"]
    assert body["author_name"] == "Alice"
    assert body["author_profile"]["login"] == "alice-gh"
    assert body["committer_name"] == "Bob"
    assert body["committer_profile"]["login"] == "bob-gh"
    assert body["parents"] == ["1" * 40, "2" * 40]
    assert body["stats"] == {"total": 25, "additions": 15, "deletions": 10}

    files_by_name = {f["filename"]: f for f in body["files"]}
    assert files_by_name["src/new.py"]["status"] == "added"
    assert files_by_name["src/new.py"]["patch_truncated"] is False

    assert files_by_name["src/app.py"]["status"] == "modified"
    assert files_by_name["src/app.py"]["patch_truncated"] is True
    assert len(files_by_name["src/app.py"]["patch"]) == MAX_COMMIT_PATCH_CHARS

    assert files_by_name["old.txt"]["status"] == "removed"
    assert files_by_name["old.txt"]["patch"] is None
    assert files_by_name["old.txt"]["patch_truncated"] is False

    assert files_by_name["docs/new-guide.md"]["status"] == "renamed"
    assert files_by_name["docs/new-guide.md"]["previous_filename"] == "docs/old-guide.md"
    assert files_by_name["docs/new-guide.md"]["patch"] is None

    # 2. Missing author and committer metadata handled gracefully
    sparse_res = client.get(f"/github/repositories/octo/demo/commits/{sha_sparse}")
    assert sparse_res.status_code == 200
    sparse_body = sparse_res.json()
    assert sparse_body["author_name"] is None
    assert sparse_body["author_profile"] is None
    assert sparse_body["committer_name"] is None
    assert sparse_body["committer_profile"] is None
    assert sparse_body["stats"] == {"total": 0, "additions": 0, "deletions": 0}

    # 3. Slash-containing ref works cleanly
    slash_ref_res = client.get("/github/repositories/octo/demo/commits/feature/my-branch")
    assert slash_ref_res.status_code == 200
    assert slash_ref_res.json()["sha"] == sha_sparse

    # 4. Unknown commit SHA returns 404 (for both GitHub 404 and GitHub 422)
    assert client.get(f"/github/repositories/octo/demo/commits/{sha_unknown_404}").status_code == 404
    assert client.get(f"/github/repositories/octo/demo/commits/{sha_unknown_422}").status_code == 404

    # 5. Token never leaked in response or logs
    assert "gho_detail_tok" not in detail_res.text
    assert "gho_detail_tok" not in caplog.text
    assert settings.github_client_secret not in caplog.text


def test_github_oauth_service_type_hints_resolve_cleanly() -> None:
    import inspect
    from typing import get_type_hints
    from app.services import github_oauth_service

    for _name, fn in inspect.getmembers(github_oauth_service, inspect.isfunction):
        if fn.__module__ == github_oauth_service.__name__:
            get_type_hints(fn)
