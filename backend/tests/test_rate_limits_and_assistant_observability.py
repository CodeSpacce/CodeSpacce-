"""Regression tests for A5.1.3 endpoint rate limits and assistant observability."""

from __future__ import annotations

import logging
from types import SimpleNamespace

from fastapi.testclient import TestClient
import httpx

from app.database.config import Settings, get_settings
from app.integrations.backend_contracts import UserDTO, get_authenticated_user, get_workspace_store
from app.main import app
from app.routes.auth import get_current_user
from tests.d4_fixtures import InMemoryWorkspaceStore


def _override_settings(
    *,
    login_ip_limit: int = 20,
    login_acct_limit: int = 10,
    reset_ip_limit: int = 10,
    reset_acct_limit: int = 5,
    trust_proxy_headers: bool = False,
) -> Settings:
    return Settings(
        _env_file=None,
        postgres_password="local_dev_password",
        trust_proxy_headers=trust_proxy_headers,
        auth_login_max_attempts_per_ip=login_ip_limit,
        auth_login_max_attempts_per_account=login_acct_limit,
        auth_password_reset_max_attempts_per_ip=reset_ip_limit,
        auth_password_reset_max_attempts_per_account=reset_acct_limit,
        auth_rate_limit_window_seconds=300,
    )


def test_assistant_chat_rate_limit_and_user_isolation(monkeypatch) -> None:
    monkeypatch.delenv("CODESPACCE_AI_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)

    active_user = SimpleNamespace(id=101, name="User A", email="a@example.com")
    app.dependency_overrides[get_current_user] = lambda: active_user
    try:
        with TestClient(app) as client:
            for _ in range(20):
                res = client.post("/assistant/chat", json={"prompt": "explain this"})
                assert res.status_code == 200
                assert res.json()["mode"] == "static-analysis"

            blocked = client.post("/assistant/chat", json={"prompt": "explain this"})
            assert blocked.status_code == 429
            assert int(blocked.headers["Retry-After"]) >= 1

            # Different authenticated user is isolated
            active_user = SimpleNamespace(id=102, name="User B", email="b@example.com")
            res_b = client.post("/assistant/chat", json={"prompt": "explain this"})
            assert res_b.status_code == 200
    finally:
        app.dependency_overrides.clear()


def test_share_link_redeem_rate_limit_and_user_isolation() -> None:
    store = InMemoryWorkspaceStore(rbac_active=True)
    user_a = store.seed_user(name="User A", email="share-a@example.com")
    user_b = store.seed_user(name="User B", email="share-b@example.com")
    active_user: UserDTO = user_a

    app.dependency_overrides[get_workspace_store] = lambda: store
    app.dependency_overrides[get_authenticated_user] = lambda: active_user
    try:
        with TestClient(app) as client:
            for _ in range(15):
                res = client.post("/share-links/redeem", json={"token": "nonexistent-token"})
                assert res.status_code == 404

            blocked = client.post("/share-links/redeem", json={"token": "nonexistent-token"})
            assert blocked.status_code == 429
            assert int(blocked.headers["Retry-After"]) >= 1

            active_user = user_b
            res_b = client.post("/share-links/redeem", json={"token": "nonexistent-token"})
            assert res_b.status_code == 404
    finally:
        app.dependency_overrides.clear()


def test_exports_rate_limit_and_user_isolation() -> None:
    store = InMemoryWorkspaceStore(rbac_active=True)
    owner = store.seed_user(name="Owner", email="exp-a@example.com")
    other = store.seed_user(name="Other", email="exp-b@example.com")
    project = store.create_project(name="RateProj", description=None, owner_id=owner.id)
    file_obj = store.create_file(
        project_id=project.id,
        folder_id=None,
        name="main.py",
        file_path="main.py",
        language="python",
        content="print(1)\n",
    )
    active_user: UserDTO = owner

    app.dependency_overrides[get_workspace_store] = lambda: store
    app.dependency_overrides[get_authenticated_user] = lambda: active_user
    try:
        with TestClient(app) as client:
            for idx in range(30):
                endpoint = (
                    f"/projects/{project.id}/export"
                    if idx % 2 == 0
                    else f"/projects/{project.id}/files/{file_obj.id}/download"
                )
                res = client.get(endpoint)
                assert res.status_code == 200

            blocked = client.get(f"/projects/{project.id}/export")
            assert blocked.status_code == 429
            assert int(blocked.headers["Retry-After"]) >= 1

            # Different user is not blocked by owner's export bucket (gets 403 RBAC, not 429)
            active_user = other
            res_other = client.get(f"/projects/{project.id}/export")
            assert res_other.status_code == 403
    finally:
        app.dependency_overrides.clear()


def test_verify_otp_and_resend_otp_rate_limits_ignore_spoofed_forwarded_headers(
    monkeypatch,
) -> None:
    from app.routes import auth as auth_routes

    monkeypatch.setattr(
        auth_routes,
        "verify_email_otp",
        lambda *args, **kwargs: (_ for _ in ()).throw(
            auth_routes.OtpVerificationError("Invalid code.")
        ),
    )
    monkeypatch.setattr(
        auth_routes,
        "resend_email_otp",
        lambda *args, **kwargs: (_ for _ in ()).throw(
            auth_routes.OtpVerificationError("Unknown account.")
        ),
    )

    test_settings = _override_settings(
        login_ip_limit=3,
        login_acct_limit=10,
        reset_ip_limit=2,
        reset_acct_limit=10,
        trust_proxy_headers=False,
    )
    app.dependency_overrides[get_settings] = lambda: test_settings
    try:
        with TestClient(app) as client:
            # Spoofing X-Forwarded-For / X-Real-IP must NOT bypass verify-otp IP limit
            for idx in range(3):
                res = client.post(
                    "/auth/verify-otp",
                    json={"email": f"u{idx}@example.com", "code": "1234"},
                    headers={
                        "X-Forwarded-For": f"198.51.100.{idx + 1}",
                        "X-Real-IP": f"198.51.100.{idx + 1}",
                    },
                )
                assert res.status_code == 400

            blocked_verify = client.post(
                "/auth/verify-otp",
                json={"email": "u99@example.com", "code": "1234"},
                headers={"X-Forwarded-For": "203.0.113.55", "X-Real-IP": "203.0.113.55"},
            )
            assert blocked_verify.status_code == 429
            assert int(blocked_verify.headers["Retry-After"]) >= 1

            # Spoofing X-Forwarded-For / X-Real-IP must NOT bypass resend-otp IP limit
            for idx in range(2):
                res = client.post(
                    "/auth/resend-otp",
                    json={"email": f"r{idx}@example.com"},
                    headers={
                        "X-Forwarded-For": f"192.0.2.{idx + 1}",
                        "X-Real-IP": f"192.0.2.{idx + 1}",
                    },
                )
                assert res.status_code == 400

            blocked_resend = client.post(
                "/auth/resend-otp",
                json={"email": "r99@example.com"},
                headers={"X-Forwarded-For": "203.0.113.77", "X-Real-IP": "203.0.113.77"},
            )
            assert blocked_resend.status_code == 429
            assert int(blocked_resend.headers["Retry-After"]) >= 1
    finally:
        app.dependency_overrides.clear()


def test_assistant_observability_logs_failures_and_redacts_secrets(
    monkeypatch,
    caplog,
) -> None:
    secret_key = "sk-secret-test-key-do-not-log"
    secret_prompt = "SECRET_USER_PROMPT_TOKEN_123"
    secret_code = "SECRET_CODE_SNIPPET_456"
    secret_upstream_body = "UPSTREAM_SECRET_RESPONSE_789"

    monkeypatch.setenv("CODESPACCE_AI_API_KEY", secret_key)
    monkeypatch.setenv("CODESPACCE_AI_BASE_URL", "https://llm.example.test/v1")
    monkeypatch.setenv("CODESPACCE_AI_MODEL", "gpt-4o-mini-test")

    active_user = SimpleNamespace(id=505, name="Obs User", email="obs@example.com")
    app.dependency_overrides[get_current_user] = lambda: active_user

    scenarios = [
        ("http_error", lambda *a, **kw: SimpleNamespace(status_code=502, text=secret_upstream_body)),
        ("timeout", lambda *a, **kw: (_ for _ in ()).throw(httpx.ReadTimeout("timed out"))),
        ("network_error", lambda *a, **kw: (_ for _ in ()).throw(httpx.ConnectError("refused"))),
        (
            "empty_response",
            lambda *a, **kw: SimpleNamespace(
                status_code=200,
                json=lambda: {"choices": [{"message": {"content": "   "}}]},
            ),
        ),
    ]

    from app.routes import assistant as assistant_routes

    class _MockClient:
        def __init__(self, post_fn):
            self._post_fn = post_fn

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb):
            return False

        def post(self, *args, **kwargs):
            return self._post_fn(*args, **kwargs)

    try:
        with TestClient(app) as client:
            for expected_category, post_impl in scenarios:
                monkeypatch.setattr(
                    assistant_routes.httpx,
                    "Client",
                    lambda *a, _fn=post_impl, **kw: _MockClient(_fn),
                )
                caplog.clear()
                with caplog.at_level(logging.WARNING, logger="app.assistant"):
                    res = client.post(
                        "/assistant/chat",
                        headers={"X-Request-ID": f"req-{expected_category}-01"},
                        json={
                            "prompt": secret_prompt,
                            "selected_code": secret_code,
                            "file_name": "app.py",
                            "language": "python",
                        },
                    )
                assert res.status_code == 200
                assert res.json()["mode"] == "static-analysis"

                messages = [r.getMessage() for r in caplog.records if r.name == "app.assistant"]
                assert len(messages) == 1
                msg = messages[0]
                assert f"category={expected_category}" in msg
                assert "provider=llm.example.test" in msg
                assert "model=gpt-4o-mini-test" in msg
                assert f"request_id=req-{expected_category}-01" in msg
                assert "fallback_used=true" in msg

                full_log_text = "\n".join(messages)
                assert secret_key not in full_log_text
                assert "Bearer" not in full_log_text
                assert secret_prompt not in full_log_text
                assert secret_code not in full_log_text
                assert secret_upstream_body not in full_log_text
    finally:
        app.dependency_overrides.clear()


def test_assistant_delimiter_balance_ignores_comments_and_multiline_strings() -> None:
    from app.routes.assistant import _check_delimiter_balance

    py_source = (
        "# don't break (\n"
        '"""\n'
        "multi-line docstring with isn't and (\n"
        '"""\n'
        "def ok():\n"
        "    return {'k': [1, 2]}\n"
    )
    assert _check_delimiter_balance(py_source, "python") == []

    c_source = (
        "// apostrophe shouldn't matter [\n"
        "/* multiline block (\n"
        "   doesn't fail */\n"
        "int main() { return 0; }\n"
    )
    assert _check_delimiter_balance(c_source, "c") == []

    js_source = (
        "const text = `multiline\n"
        "template with unclosed (\n"
        "`;\n"
        "console.log(text);\n"
    )
    assert _check_delimiter_balance(js_source, "javascript") == []

    # Genuine unmatched delimiters still report accurate line numbers
    broken_py = 's = "ok"\n# comment\nx = [1, 2\n'
    diags = _check_delimiter_balance(broken_py, "python")
    assert len(diags) == 1
    assert diags[0].line == 3
    assert "Unclosed '['" in diags[0].message
