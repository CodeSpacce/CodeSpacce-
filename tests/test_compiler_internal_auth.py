"""Regression tests for Compiler Engine fail-closed internal authentication."""

from __future__ import annotations

from fastapi import HTTPException
from fastapi.testclient import TestClient
import pytest

from app.main import app, verify_internal_token


@pytest.mark.parametrize("env_name", ["production", "staging"])
@pytest.mark.parametrize("bad_token", ["", "short", "replace-with-shared-internal-token", "aaaaaaaaaaaaaaaaaaaa"])
def test_compiler_startup_fails_closed_in_production_and_staging(
    monkeypatch,
    env_name: str,
    bad_token: str,
) -> None:
    monkeypatch.setenv("ENVIRONMENT", env_name)
    monkeypatch.setenv("COMPILER_INTERNAL_TOKEN", bad_token)

    with pytest.raises(RuntimeError) as exc_info:
        with TestClient(app):
            pass
    assert "COMPILER_INTERNAL_TOKEN" in str(exc_info.value)
    if bad_token:
        assert bad_token not in str(exc_info.value)


@pytest.mark.parametrize("env_name", ["production", "staging"])
def test_verify_internal_token_never_bypasses_when_unset_in_prod_or_staging(
    monkeypatch,
    env_name: str,
) -> None:
    monkeypatch.setenv("ENVIRONMENT", env_name)
    monkeypatch.delenv("COMPILER_INTERNAL_TOKEN", raising=False)

    with pytest.raises(HTTPException) as exc_info:
        verify_internal_token(x_compiler_internal_token="anything")
    assert exc_info.value.status_code == 503


@pytest.mark.parametrize("env_name", ["development", "test"])
def test_compiler_development_and_test_allow_unset_token(
    monkeypatch,
    env_name: str,
) -> None:
    monkeypatch.setenv("ENVIRONMENT", env_name)
    monkeypatch.delenv("COMPILER_INTERNAL_TOKEN", raising=False)

    with TestClient(app) as client:
        assert client.get("/queue/status").status_code == 200
        assert client.get("/metrics").status_code == 200


def test_compiler_protected_routes_enforce_internal_token(monkeypatch) -> None:
    strong_token = "prod-compiler-internal-token-9f8e7d6c5b4a"
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("COMPILER_INTERNAL_TOKEN", strong_token)

    with TestClient(app) as client:
        for method, path in (
            ("GET", "/queue/status"),
            ("GET", "/metrics"),
            ("POST", "/execute"),
        ):
            missing_res = client.request(method, path)
            assert missing_res.status_code == 401

            wrong_res = client.request(
                method,
                path,
                headers={"X-Compiler-Internal-Token": "wrong-token"},
            )
            assert wrong_res.status_code == 401

        assert (
            client.get(
                "/queue/status",
                headers={"X-Compiler-Internal-Token": strong_token},
            ).status_code
            == 200
        )
        assert (
            client.get(
                "/metrics",
                headers={"X-Compiler-Internal-Token": strong_token},
            ).status_code
            == 200
        )
        # Valid token reaches /execute validation (422 for missing body) rather than 401
        assert (
            client.post(
                "/execute",
                headers={"X-Compiler-Internal-Token": strong_token},
            ).status_code
            == 422
        )
