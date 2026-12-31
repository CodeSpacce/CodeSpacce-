"""Regression tests for A5.1.4 production configuration and multi-worker guardrails."""

from __future__ import annotations

import logging

from fastapi.testclient import TestClient
from pydantic import ValidationError
import pytest

from app.database.config import Settings
from app.main import app, warn_if_multi_worker_rate_limiting

_STRONG_JWT = "prod-jwt-secret-key-with-high-entropy-9f8e7d6c5b4a"
_STRONG_COMPILER_TOKEN = "prod-compiler-internal-token-3c4d5e6f"


def _valid_production_kwargs(**overrides) -> dict:
    base = {
        "_env_file": None,
        "environment": "production",
        "database_url": "postgresql+pg8000://user:pass@db.internal:5432/codespacce",
        "jwt_secret_key": _STRONG_JWT,
        "compiler_internal_token": _STRONG_COMPILER_TOKEN,
        "frontend_url": "https://app.codespacce.dev",
        "cors_allowed_origins": ["https://studio.codespacce.dev"],
        "cookie_secure": True,
        "cookie_samesite": "lax",
        "sql_echo": False,
        "trust_proxy_headers": False,
    }
    base.update(overrides)
    return base


@pytest.mark.parametrize("env_name", ["production", "staging"])
def test_valid_production_and_staging_configuration(env_name: str) -> None:
    cfg = Settings(**_valid_production_kwargs(environment=env_name))
    assert cfg.environment == env_name
    assert cfg.trust_proxy_headers is False
    assert cfg.cookie_secure is True
    assert cfg.cors_origins == [
        "https://app.codespacce.dev",
        "https://studio.codespacce.dev",
    ]

    trusted_cfg = Settings(
        **_valid_production_kwargs(environment=env_name, trust_proxy_headers=True)
    )
    assert trusted_cfg.trust_proxy_headers is True


@pytest.mark.parametrize("env_name", ["development", "test"])
def test_development_and_test_modes_preserve_local_conveniences(
    env_name: str,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    for var in (
        "JWT_SECRET_KEY",
        "COMPILER_INTERNAL_TOKEN",
        "CORS_ALLOWED_ORIGINS",
        "COOKIE_SECURE",
        "FRONTEND_URL",
    ):
        monkeypatch.delenv(var, raising=False)
    dev_cfg = Settings(
        _env_file=None,
        environment=env_name,
        postgres_password="local_dev_password",
    )
    assert dev_cfg.environment == env_name
    assert dev_cfg.cookie_secure is False
    assert dev_cfg.jwt_secret_key is None
    assert dev_cfg.compiler_internal_token is None
    assert dev_cfg.cors_origins == ["http://localhost:5173"]


@pytest.mark.parametrize(
    "bad_jwt",
    [None, "short-secret", "changeme" * 5, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],
)
def test_production_rejects_missing_or_weak_jwt_secret_without_leaking_value(
    bad_jwt: str | None,
) -> None:
    with pytest.raises(ValidationError) as exc_info:
        Settings(**_valid_production_kwargs(jwt_secret_key=bad_jwt))
    err_str = str(exc_info.value)
    err_repr = repr(exc_info.value)
    assert "JWT_SECRET_KEY" in err_str
    for secret in (bad_jwt, _STRONG_COMPILER_TOKEN, "postgresql+pg8000://user:pass@db.internal:5432/codespacce"):
        if secret:
            assert secret not in err_str
            assert secret not in err_repr


@pytest.mark.parametrize(
    "bad_token",
    [None, "too-short", "local_dev_secret", "bbbbbbbbbbbbbbbbbbbb"],
)
def test_production_enforces_strong_compiler_internal_token_without_leaking_value(
    bad_token: str | None,
) -> None:
    with pytest.raises(ValidationError) as exc_info:
        Settings(**_valid_production_kwargs(compiler_internal_token=bad_token))
    err_str = str(exc_info.value)
    err_repr = repr(exc_info.value)
    assert "COMPILER_INTERNAL_TOKEN" in err_str
    for secret in (bad_token, _STRONG_JWT, "postgresql+pg8000://user:pass@db.internal:5432/codespacce"):
        if secret:
            assert secret not in err_str
            assert secret not in err_repr


def test_validation_error_hides_postgres_password_and_other_secrets() -> None:
    pg_secret = "super-secret-pg-password-999"
    with pytest.raises(ValidationError) as exc_info:
        Settings(
            **_valid_production_kwargs(
                database_url=None,
                postgres_password=pg_secret,
                cookie_secure=False,
            )
        )
    err_str = str(exc_info.value)
    err_repr = repr(exc_info.value)
    assert "COOKIE_SECURE" in err_str
    assert pg_secret not in err_str
    assert pg_secret not in err_repr
    assert _STRONG_JWT not in err_str
    assert _STRONG_JWT not in err_repr
    assert _STRONG_COMPILER_TOKEN not in err_str
    assert _STRONG_COMPILER_TOKEN not in err_repr


@pytest.mark.parametrize("env_name", ["production", "staging"])
def test_production_and_staging_reject_insecure_cookies_sqlite_and_sql_echo(
    env_name: str,
) -> None:
    with pytest.raises(ValidationError, match="COOKIE_SECURE"):
        Settings(**_valid_production_kwargs(environment=env_name, cookie_secure=False))

    with pytest.raises(ValidationError, match="COOKIE_SECURE"):
        Settings(
            **_valid_production_kwargs(
                environment=env_name, cookie_secure=False, cookie_samesite="none"
            )
        )

    with pytest.raises(ValidationError, match="SQL_ECHO"):
        Settings(**_valid_production_kwargs(environment=env_name, sql_echo=True))

    with pytest.raises(ValidationError, match="SQLite"):
        Settings(
            **_valid_production_kwargs(
                environment=env_name, database_url="sqlite:///./prod.db"
            )
        )


def test_backend_compiler_client_sends_configured_internal_token() -> None:
    import httpx
    from app.services.compiler_client import CompilerServiceClient

    captured_headers: dict[str, str] = {}

    def _handler(request: httpx.Request) -> httpx.Response:
        captured_headers.update(dict(request.headers))
        return httpx.Response(200, json={"languages": []})

    cfg = Settings(**_valid_production_kwargs())
    mock_http = httpx.Client(transport=httpx.MockTransport(_handler))
    client = CompilerServiceClient(cfg, client=mock_http)
    client.list_languages()
    assert captured_headers.get("x-compiler-internal-token") == _STRONG_COMPILER_TOKEN


@pytest.mark.parametrize(
    "bad_origin",
    ["*", "https://*.codespacce.dev", "http://app.codespacce.dev"],
)
def test_production_rejects_wildcard_and_http_cors_origins(bad_origin: str) -> None:
    with pytest.raises(ValidationError):
        Settings(**_valid_production_kwargs(cors_allowed_origins=[bad_origin]))


def test_multi_worker_startup_guardrail_logs_warning(monkeypatch, caplog) -> None:
    monkeypatch.delenv("WEB_CONCURRENCY", raising=False)
    monkeypatch.delenv("UVICORN_WORKERS", raising=False)
    assert warn_if_multi_worker_rate_limiting() is None

    monkeypatch.setenv("WEB_CONCURRENCY", "1")
    assert warn_if_multi_worker_rate_limiting() is None

    monkeypatch.setenv("WEB_CONCURRENCY", "4")
    caplog.clear()
    with caplog.at_level(logging.WARNING, logger="app.startup"):
        with TestClient(app) as client:
            res = client.get("/health")
            assert res.status_code == 200

    startup_logs = [
        r.getMessage() for r in caplog.records if r.name == "app.startup"
    ]
    assert len(startup_logs) == 1
    assert "workers=4" in startup_logs[0]
    assert "process-local" in startup_logs[0]

    monkeypatch.delenv("WEB_CONCURRENCY", raising=False)
    monkeypatch.setenv("UVICORN_WORKERS", "2")
    caplog.clear()
    with caplog.at_level(logging.WARNING, logger="app.startup"):
        assert warn_if_multi_worker_rate_limiting() == 2
    assert any("UVICORN_WORKERS" in r.getMessage() for r in caplog.records)
