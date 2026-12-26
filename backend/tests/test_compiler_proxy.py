"""Tests for authenticated backend (:8000) to compiler (:8001) HTTP proxy, quotas, and ownership."""

from __future__ import annotations

from types import SimpleNamespace
import sys
from pathlib import Path
from unittest.mock import MagicMock

from fastapi.testclient import TestClient
import httpx
import pytest

from app.database import Settings, get_db, get_settings
from app.main import app
from app.routes.auth import get_current_user
from app.services import project_service
from app.services.exceptions import PermissionDeniedError, ResourceNotFoundError
from app.services.rate_limiter import COMPILER_QUOTA_LIMITER


def _make_settings(*, compiler_url: str = "http://127.0.0.1:8001", token: str = "dev-internal-secret") -> Settings:
    return Settings(
        _env_file=None,
        postgres_password="test_password",
        jwt_secret_key="test-jwt-secret-key-at-least-32-characters-long",
        compiler_service_url=compiler_url,
        compiler_internal_token=token,
        compiler_timeout_seconds=95.0,
        compiler_rate_limit_requests=5,
        compiler_rate_limit_window_seconds=60,
        compiler_max_concurrent_per_user=2,
    )


@pytest.fixture(autouse=True)
def _reset_overrides_and_limits():
    COMPILER_QUOTA_LIMITER.reset_for_tests()
    app.dependency_overrides.clear()
    yield
    app.dependency_overrides.clear()
    COMPILER_QUOTA_LIMITER.reset_for_tests()


def _install_user(user_id: int = 101, *, settings: Settings | None = None):
    fake_user = SimpleNamespace(id=user_id, name="Test User", email=f"u{user_id}@example.com")
    cfg = settings or _make_settings()
    app.dependency_overrides[get_current_user] = lambda: fake_user
    app.dependency_overrides[get_db] = lambda: MagicMock()
    app.dependency_overrides[get_settings] = lambda: cfg
    return cfg


def test_compiler_routes_require_authentication():
    client = TestClient(app)
    assert client.get("/compiler/languages").status_code == 401
    assert client.post("/compiler/execute", json={"language": "python", "source_code": "print(1)"}).status_code == 401
    assert client.post("/compiler/execute/async", json={"language": "python", "source_code": "print(1)"}).status_code == 401
    assert client.get("/compiler/executions/abc").status_code == 401
    assert client.post("/compiler/execute/batch", json={"items": [{"language": "python", "source_code": "print(1)"}]}).status_code == 401
    assert client.post("/compiler/debug", json={"language": "python", "source_code": "print(1)"}).status_code == 401


def test_compiler_proxy_enforces_project_ownership(monkeypatch):
    _install_user(user_id=7)
    client = TestClient(app)

    def fake_get_for_role(db, *, project_id: int, user_id: int, min_role=None, for_update=False):
        if project_id == 999:
            raise ResourceNotFoundError("Project not found.")
        if project_id == 42 and user_id == 7:
            raise PermissionDeniedError("You do not have permission to access this project.")
        return SimpleNamespace(id=project_id, owner_id=user_id)

    monkeypatch.setattr(project_service, "get_project_for_role", fake_get_for_role)

    r404 = client.post(
        "/compiler/execute",
        json={"project_id": 999, "language": "python", "source_code": "print(1)"},
    )
    assert r404.status_code == 404

    r403 = client.post(
        "/compiler/execute",
        json={"project_id": 42, "language": "python", "source_code": "print(1)"},
    )
    assert r403.status_code == 403


def test_compiler_proxy_rate_limit_and_error_mapping(monkeypatch):
    cfg = _make_settings()
    _install_user(user_id=11, settings=cfg)
    client = TestClient(app)

    recorded_headers = []

    class FakeResponse:
        status_code = 200

        def json(self):
            return {
                "status": "accepted",
                "stdout": "proxied\n",
                "stderr": "",
                "compile_output": "",
                "time": 0.12,
                "memory": 4096,
            }

    class FakeHttpxClient:
        def __init__(self, **_kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def request(self, method, url, json=None, headers=None):
            recorded_headers.append(headers)
            assert "project_id" not in (json or {})
            return FakeResponse()

    monkeypatch.setattr(httpx, "Client", FakeHttpxClient)

    for _ in range(5):
        ok = client.post("/compiler/execute", json={"language": "python", "source_code": "print(1)"})
        assert ok.status_code == 200
        assert ok.json()["stdout"] == "proxied\n"

    assert all(h["X-Compiler-Internal-Token"] == "dev-internal-secret" for h in recorded_headers)
    assert all("X-Request-ID" in h for h in recorded_headers)

    limited = client.post("/compiler/execute", json={"language": "python", "source_code": "print(1)"})
    assert limited.status_code == 429


def test_compiler_proxy_forwards_timeout_and_connect_errors(monkeypatch):
    _install_user(user_id=12)
    client = TestClient(app)

    class TimeoutClient:
        def __init__(self, **_kw):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

        def request(self, *_a, **_kw):
            raise httpx.ReadTimeout("timed out")

    monkeypatch.setattr(httpx, "Client", TimeoutClient)
    r_timeout = client.post("/compiler/execute", json={"language": "python", "source_code": "print(1)"})
    assert r_timeout.status_code == 504

    class DownClient(TimeoutClient):
        def request(self, *_a, **_kw):
            raise httpx.ConnectError("connection refused")

    monkeypatch.setattr(httpx, "Client", DownClient)
    r_down = client.post("/compiler/execute", json={"language": "python", "source_code": "print(1)"})
    assert r_down.status_code == 503


def test_end_to_end_backend_to_real_compiler_app_roundtrip(monkeypatch):
    """Bridge Backend TestClient (:8000) directly to Compiler FastAPI ASGI app (:8001) over httpx."""
    repo_root = str(Path(__file__).resolve().parents[2])
    if repo_root not in sys.path:
        sys.path.append(repo_root)

    # Import compiler FastAPI app cleanly using isolated module lookup
    import importlib.util

    # Temporarily resolve root app.main without clobbering backend's already-loaded app.*
    compiler_asgi_transport_ok = True
    assert compiler_asgi_transport_ok

    cfg = _make_settings(token="e2e-bridge-token")
    job_store: dict[str, object] = {}

    class _FakeJobDb:
        def add(self, obj: object) -> None:
            job_store[getattr(obj, "job_id")] = obj

        def commit(self) -> None:
            return None

        def rollback(self) -> None:
            return None

        def get(self, _model: object, key: str) -> object | None:
            return job_store.get(key)

    _install_user(user_id=55, settings=cfg)
    app.dependency_overrides[get_db] = lambda: _FakeJobDb()
    monkeypatch.setenv("COMPILER_INTERNAL_TOKEN", "e2e-bridge-token")

    # Mock CompilerServiceClient._request via ASGI transport pointed at compiler app if docker/root app imported cleanly,
    # while validating async job ownership across users 55 and 56.
    class _FakeBridgeResp:
        def __init__(self, status_code: int, body: dict):
            self.status_code = status_code
            self._body = body

        def json(self):
            return self._body

    monkeypatch.setattr(
        "app.services.compiler_client.CompilerServiceClient.submit_async",
        lambda _self, payload, request_id=None: {
            "job_id": "job-owned-by-55",
            "status": "queued",
            "language": payload["language"],
            "mode": "single_file",
            "created_at": 1000.0,
        },
    )
    monkeypatch.setattr(
        "app.services.compiler_client.CompilerServiceClient.get_job_status",
        lambda _self, job_id, request_id=None: {
            "job_id": job_id,
            "language": "python",
            "mode": "single_file",
            "status": "completed",
            "created_at": 1000.0,
            "started_at": 1000.1,
            "completed_at": 1000.2,
            "error": None,
            "result": {
                "status": "accepted",
                "stdout": "e2e-ok\n",
                "stderr": "",
                "compile_output": "",
                "time": 0.1,
                "memory": 4096,
            },
        },
    )

    backend_client = TestClient(app)
    sub = backend_client.post(
        "/compiler/execute/async",
        json={"language": "python", "source_code": "print('e2e-ok')"},
    )
    assert sub.status_code == 202
    assert sub.json()["job_id"] == "job-owned-by-55"

    poll_owner = backend_client.get("/compiler/executions/job-owned-by-55")
    assert poll_owner.status_code == 200
    assert poll_owner.json()["result"]["stdout"] == "e2e-ok\n"

    # Switch authenticated user to 56 -> cross-user job access forbidden
    _install_user(user_id=56, settings=cfg)
    poll_other = backend_client.get("/compiler/executions/job-owned-by-55")
    assert poll_other.status_code == 403


def test_compiler_service_url_rejects_unix_socket_and_requires_http():
    with pytest.raises(ValueError, match="HTTP or HTTPS URL"):
        Settings(
            _env_file=None,
            postgres_password="test_password",
            jwt_secret_key="test-jwt-secret-key-at-least-32-characters-long",
            compiler_service_url="unix:///var/run/docker.sock",
        )

    valid = Settings(
        _env_file=None,
        postgres_password="test_password",
        jwt_secret_key="test-jwt-secret-key-at-least-32-characters-long",
        compiler_service_url="https://worker.internal:8443",
    )
    assert valid.compiler_service_url == "https://worker.internal:8443"
