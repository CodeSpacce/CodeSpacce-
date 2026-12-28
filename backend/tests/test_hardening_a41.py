"""Tests for Phase A4.1: request-body limits, file quotas, and auth rate limiting."""

from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
import json
import threading
from types import SimpleNamespace
import uuid

from fastapi import HTTPException
from fastapi.testclient import TestClient
import pytest
from sqlalchemy.orm import Session
from starlette.requests import Request as StarletteRequest

from app.database import Settings, get_settings
from app.database.session import SessionLocal
from app.integrations.backend_contracts import ProjectRole
from app.main import app
from app.models.project import Project
from app.models.project_member import ProjectMember
from app.models.user import User
from app.schemas.file import FileCreate
from app.services import file_service
from app.services.d4_exceptions import PayloadTooLargeError
from app.services.rate_limiter import (
    AUTH_RATE_LIMITER,
    SlidingWindowRateLimiter,
    extract_client_ip,
)
from tests.conftest import issue_auth_headers, make_workspace_test_settings


def _override_settings(**overrides) -> Settings:
    base = make_workspace_test_settings().model_dump()
    base.update(overrides)
    return Settings(_env_file=None, **base)


# ---------------------------------------------------------------------------
# 1. Request-Body Size Protection
# ---------------------------------------------------------------------------


def test_request_body_limit_accepts_normal_and_rejects_oversized_content_length(
    workspace_client: TestClient,
    owner_headers: dict[str, str],
) -> None:
    small_settings = _override_settings(
        max_request_body_bytes=1024,
        max_compiler_proxy_body_bytes=4096,
    )
    app.dependency_overrides[get_settings] = lambda: small_settings

    # Normal request under 1024 bytes succeeds
    ok_res = workspace_client.post(
        "/projects",
        json={"name": "Normal Project", "description": "ok"},
        headers=owner_headers,
    )
    assert ok_res.status_code == 201

    # Oversized request (> 1024 bytes) rejected pre-parse with 413
    oversized_body = json.dumps({"name": "Big", "description": "x" * 1500})
    big_res = workspace_client.post(
        "/projects",
        content=oversized_body,
        headers={**owner_headers, "Content-Type": "application/json"},
    )
    assert big_res.status_code == 413
    assert "maximum allowed size" in big_res.json()["detail"]


def test_request_body_limit_handles_chunked_streaming_without_content_length(
    workspace_client: TestClient,
    owner_headers: dict[str, str],
) -> None:
    small_settings = _override_settings(max_request_body_bytes=1024)
    app.dependency_overrides[get_settings] = lambda: small_settings

    def _chunked_payload():
        yield b'{"name":"Streamed","description":"'
        for _ in range(20):
            yield b"a" * 100
        yield b'"}'

    res = workspace_client.post(
        "/projects",
        content=_chunked_payload(),
        headers={**owner_headers, "Content-Type": "application/json"},
    )
    assert res.status_code == 413


def test_request_body_limit_rejects_invalid_and_duplicate_content_length(
    workspace_client: TestClient,
    owner_headers: dict[str, str],
) -> None:
    res = workspace_client.post(
        "/projects",
        content=b"{}",
        headers={
            **owner_headers,
            "Content-Type": "application/json",
            "Content-Length": "not-a-number",
        },
    )
    assert res.status_code == 400


def test_compiler_proxy_uses_dedicated_higher_body_limit(
    workspace_client: TestClient,
    owner_headers: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    cfg = _override_settings(
        max_request_body_bytes=1024,
        max_compiler_proxy_body_bytes=4096,
    )
    app.dependency_overrides[get_settings] = lambda: cfg
    monkeypatch.setattr(
        "app.services.compiler_client.CompilerServiceClient.execute",
        lambda _self, _payload, request_id=None: {
            "status": "accepted",
            "stdout": "ok\n",
            "stderr": "",
            "compile_output": "",
            "time": 0.01,
            "memory": 1024,
        },
    )

    # 2048 bytes exceeds general 1024 limit, but is within 4096 compiler proxy limit
    mid_res = workspace_client.post(
        "/compiler/execute",
        json={"language": "python", "source_code": f"x = '{'a' * 1900}'"},
        headers=owner_headers,
    )
    assert mid_res.status_code == 200

    # > 4096 bytes on /compiler/* is rejected with 413
    too_big_res = workspace_client.post(
        "/compiler/execute",
        json={"language": "python", "source_code": f"x = '{'a' * 5000}'"},
        headers=owner_headers,
    )
    assert too_big_res.status_code == 413

    # Non-compiler paths like /compiler-other keep the smaller 1024-byte limit
    other_res = workspace_client.post(
        "/compiler-other",
        json={"language": "python", "source_code": f"x = '{'a' * 1900}'"},
        headers=owner_headers,
    )
    assert other_res.status_code == 413


def test_request_body_limit_rejects_duplicate_content_length_raw_asgi() -> None:
    async def _run() -> tuple[int, dict]:
        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "POST",
            "scheme": "http",
            "path": "/projects",
            "raw_path": b"/projects",
            "query_string": b"",
            "headers": [
                (b"content-type", b"application/json"),
                (b"content-length", b"2"),
                (b"content-length", b"2"),
            ],
            "client": ("127.0.0.1", 12345),
            "server": ("testserver", 80),
        }
        sent: list[dict] = []

        async def receive():
            return {"type": "http.request", "body": b"{}", "more_body": False}

        async def send(message):
            sent.append(message)

        await app(scope, receive, send)
        start = next(m for m in sent if m["type"] == "http.response.start")
        body = b"".join(m.get("body", b"") for m in sent if m["type"] == "http.response.body")
        return start["status"], json.loads(body.decode("utf-8"))

    status_code, payload = asyncio.run(_run())
    assert status_code == 400
    assert "Duplicate Content-Length" in payload["detail"]


def test_request_body_limit_handles_client_disconnect_mid_stream(
    workspace_settings: Settings,
) -> None:
    small_settings = _override_settings(max_request_body_bytes=2048)
    app.dependency_overrides[get_settings] = lambda: small_settings
    try:
        async def _run() -> int:
            scope = {
                "type": "http",
                "asgi": {"version": "3.0"},
                "http_version": "1.1",
                "method": "POST",
                "scheme": "http",
                "path": "/auth/login",
                "raw_path": b"/auth/login",
                "query_string": b"",
                "headers": [(b"content-type", b"application/json")],
                "client": ("127.0.0.1", 12345),
                "server": ("testserver", 80),
            }
            sent: list[dict] = []
            chunks = iter(
                [
                    {"type": "http.request", "body": b'{"email":', "more_body": True},
                    {"type": "http.disconnect"},
                ]
            )

            async def receive():
                return next(chunks, {"type": "http.disconnect"})

            async def send(message):
                sent.append(message)

            await app(scope, receive, send)
            start = next(m for m in sent if m["type"] == "http.response.start")
            return start["status"]

        status_code = asyncio.run(_run())
        assert status_code in {400, 422}
    finally:
        app.dependency_overrides.clear()


# ---------------------------------------------------------------------------
# 2. File Content & Project Quotas
# ---------------------------------------------------------------------------


def test_file_content_and_project_count_quotas_and_rbac(
    workspace_client: TestClient,
    workspace_db: Session,
    workspace_settings: Settings,
    owner_headers: dict[str, str],
) -> None:
    quota_settings = _override_settings(
        max_file_content_bytes=1024,
        max_project_files=2,
    )
    app.dependency_overrides[get_settings] = lambda: quota_settings

    viewer, viewer_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="Quota Viewer",
        email=f"qviewer-{uuid.uuid4().hex[:8]}@example.com",
        google_id=f"g-qv-{uuid.uuid4().hex[:8]}",
    )

    proj_res = workspace_client.post(
        "/projects",
        json={"name": "Quota Project"},
        headers=owner_headers,
    )
    assert proj_res.status_code == 201
    project_id = proj_res.json()["id"]

    workspace_db.add(
        ProjectMember(project_id=project_id, user_id=viewer.id, role=ProjectRole.VIEWER.value)
    )
    workspace_db.flush()

    # Viewer still gets 403 before quota checks
    viewer_res = workspace_client.post(
        f"/projects/{project_id}/files",
        json={"name": "v.py", "language": "python", "content": "x = 1"},
        headers=viewer_headers,
    )
    assert viewer_res.status_code == 403

    # Oversized file content on create returns 413
    oversized_create = workspace_client.post(
        f"/projects/{project_id}/files",
        json={"name": "big.py", "language": "python", "content": "a" * 1025},
        headers=owner_headers,
    )
    assert oversized_create.status_code == 413

    # Create 2 valid files up to max_project_files=2
    f1 = workspace_client.post(
        f"/projects/{project_id}/files",
        json={"name": "f1.py", "language": "python", "content": "print(1)"},
        headers=owner_headers,
    )
    assert f1.status_code == 201
    f1_id = f1.json()["id"]

    f2 = workspace_client.post(
        f"/projects/{project_id}/files",
        json={"name": "f2.py", "language": "python", "content": "print(2)"},
        headers=owner_headers,
    )
    assert f2.status_code == 201

    # 3rd file exceeds max_project_files=2 -> 413
    f3 = workspace_client.post(
        f"/projects/{project_id}/files",
        json={"name": "f3.py", "language": "python", "content": "print(3)"},
        headers=owner_headers,
    )
    assert f3.status_code == 413

    # Oversized update returns 413
    oversized_update = workspace_client.patch(
        f"/projects/{project_id}/files/{f1_id}",
        json={"content": "b" * 1025, "expected_version": 1},
        headers=owner_headers,
    )
    assert oversized_update.status_code == 413

    # Multibyte UTF-8 content: 400 emojis = 400 chars (< 1024) but 1600 UTF-8 bytes (> 1024) -> 413
    multibyte_update = workspace_client.patch(
        f"/projects/{project_id}/files/{f1_id}",
        json={"content": "🚀" * 400, "expected_version": 1},
        headers=owner_headers,
    )
    assert multibyte_update.status_code == 413


def test_concurrent_file_creation_cannot_bypass_project_quota_postgresql() -> None:
    created_user_id: int | None = None
    quota_settings = _override_settings(max_project_files=2)
    try:
        with SessionLocal() as setup_db:
            owner = User(
                name="Concurrent Quota Owner",
                email=f"cq-{uuid.uuid4().hex[:8]}@example.com",
                auth_provider="email",
                email_verified=True,
            )
            setup_db.add(owner)
            setup_db.flush()
            created_user_id = owner.id

            project = Project(name="Concurrent Quota Proj", owner_id=owner.id)
            setup_db.add(project)
            setup_db.commit()
            project_id = project.id

        barrier = threading.Barrier(4)

        def _worker(idx: int) -> str:
            with SessionLocal() as worker_db:
                barrier.wait(timeout=5)
                try:
                    file_service.create_file(
                        worker_db,
                        project_id=project_id,
                        owner_id=created_user_id,
                        data=FileCreate(
                            name=f"c{idx}.py",
                            language="python",
                            content=f"x = {idx}",
                        ),
                        settings=quota_settings,
                    )
                    return "created"
                except PayloadTooLargeError:
                    worker_db.rollback()
                    return "quota"

        with ThreadPoolExecutor(max_workers=4) as pool:
            outcomes = [f.result() for f in [pool.submit(_worker, i) for i in range(4)]]

        assert outcomes.count("created") == 2
        assert outcomes.count("quota") == 2
    finally:
        if created_user_id is not None:
            with SessionLocal() as cleanup_db:
                user_obj = cleanup_db.get(User, created_user_id)
                if user_obj is not None:
                    cleanup_db.delete(user_obj)
                    cleanup_db.commit()


# ---------------------------------------------------------------------------
# 3. Authentication Rate Limiting
# ---------------------------------------------------------------------------


def test_auth_login_rate_limit_normalization_and_retry_after(
    workspace_client: TestClient,
) -> None:
    cfg = _override_settings(
        auth_rate_limit_window_seconds=60,
        auth_login_max_attempts_per_ip=10,
        auth_login_max_attempts_per_account=2,
        trust_proxy_headers=False,
    )
    app.dependency_overrides[get_settings] = lambda: cfg

    # Account limit = 2, even with whitespace/case variations and spoofed X-Forwarded-For
    r1 = workspace_client.post(
        "/auth/login",
        json={"email": "Alice@Example.com", "password": "WrongPassword1"},
        headers={"X-Forwarded-For": "1.2.3.4"},
    )
    r2 = workspace_client.post(
        "/auth/login",
        json={"email": "  alice@example.com ", "password": "WrongPassword1"},
        headers={"X-Forwarded-For": "5.6.7.8"},
    )
    assert r1.status_code == 401
    assert r2.status_code == 401

    r3 = workspace_client.post(
        "/auth/login",
        json={"email": "ALICE@EXAMPLE.COM", "password": "WrongPassword1"},
        headers={"X-Forwarded-For": "9.10.11.12"},
    )
    assert r3.status_code == 429
    assert int(r3.headers["Retry-After"]) >= 1

    # Invalid input still hits IP rate limit on /auth/login
    AUTH_RATE_LIMITER.reset_for_tests()
    cfg_ip = _override_settings(
        auth_rate_limit_window_seconds=60,
        auth_login_max_attempts_per_ip=2,
        auth_login_max_attempts_per_account=10,
    )
    app.dependency_overrides[get_settings] = lambda: cfg_ip
    assert workspace_client.post("/auth/login", json={"email": "bad", "password": ""}).status_code == 422
    assert workspace_client.post("/auth/login", json={"email": "bad", "password": ""}).status_code == 422
    blocked = workspace_client.post("/auth/login", json={"email": "bad", "password": ""})
    assert blocked.status_code == 429


def test_auth_register_forgot_and_reset_password_rate_limits(
    workspace_client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        "app.services.auth_service.send_registration_otp_email",
        lambda **_kwargs: None,
    )
    monkeypatch.setattr(
        "app.services.auth_service.send_password_reset_email",
        lambda **_kwargs: None,
    )

    cfg = _override_settings(
        auth_rate_limit_window_seconds=60,
        auth_register_max_attempts_per_ip=5,
        auth_register_max_attempts_per_account=1,
        auth_password_reset_max_attempts_per_ip=5,
        auth_password_reset_max_attempts_per_account=1,
        smtp_host="smtp.example.com",
        smtp_from_email="no-reply@example.com",
    )
    app.dependency_overrides[get_settings] = lambda: cfg

    # Register rate limit (account=1)
    reg1 = workspace_client.post(
        "/auth/register",
        json={"name": "User", "email": "RegTest@Example.com", "password": "Password123"},
    )
    assert reg1.status_code == 201
    reg2 = workspace_client.post(
        "/auth/register",
        json={"name": "User", "email": "regtest@example.com", "password": "Password123"},
    )
    assert reg2.status_code == 429
    assert int(reg2.headers["Retry-After"]) >= 1

    # Forgot-password rate limit: generic 200 then 429 without enumerating existence
    fg1 = workspace_client.post(
        "/auth/forgot-password",
        json={"email": "NonExistent@Example.com"},
    )
    assert fg1.status_code == 200
    fg2 = workspace_client.post(
        "/auth/forgot-password",
        json={"email": "nonexistent@example.com"},
    )
    assert fg2.status_code == 429
    assert int(fg2.headers["Retry-After"]) >= 1

    # Reset-password rate limit (token=1)
    rs1 = workspace_client.post(
        "/auth/reset-password",
        json={"token": "some-invalid-reset-token-value", "new_password": "NewPassword123"},
    )
    assert rs1.status_code == 400
    rs2 = workspace_client.post(
        "/auth/reset-password",
        json={"token": "some-invalid-reset-token-value", "new_password": "NewPassword123"},
    )
    assert rs2.status_code == 429
    assert int(rs2.headers["Retry-After"]) >= 1


def test_extract_client_ip_proxy_header_spoofing_protection() -> None:
    scope = {
        "type": "http",
        "headers": [
            (b"x-forwarded-for", b"1.2.3.4, 198.51.100.77"),
            (b"x-real-ip", b"203.0.113.9"),
        ],
        "client": ("10.0.0.5", 50000),
    }
    req = StarletteRequest(scope)
    assert extract_client_ip(req, trust_proxy_headers=False) == "10.0.0.5"
    assert extract_client_ip(req, trust_proxy_headers=True) == "203.0.113.9"

    # Without X-Real-IP, rightmost X-Forwarded-For entry wins over spoofed leftmost entry
    scope_xff = {
        "type": "http",
        "headers": [(b"x-forwarded-for", b"1.2.3.4, 198.51.100.77")],
        "client": ("10.0.0.5", 50000),
    }
    assert extract_client_ip(StarletteRequest(scope_xff), trust_proxy_headers=True) == "198.51.100.77"


def test_sliding_window_rate_limiter_concurrent_thread_safety() -> None:
    limiter = SlidingWindowRateLimiter()
    barrier = threading.Barrier(8)

    def _worker() -> str:
        barrier.wait(timeout=5)
        try:
            limiter.check_rate_limit("auth:login:ip:10.0.0.1", max_requests=3, window_seconds=60)
            return "allowed"
        except HTTPException as exc:
            assert exc.status_code == 429
            return "limited"

    with ThreadPoolExecutor(max_workers=8) as pool:
        results = [f.result() for f in [pool.submit(_worker) for _ in range(8)]]

    assert results.count("allowed") == 3
    assert results.count("limited") == 5
