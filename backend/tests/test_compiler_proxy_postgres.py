"""Live PostgreSQL + JWT session integration tests for /compiler/* proxy routes."""

from __future__ import annotations

from fastapi.testclient import TestClient


def test_postgres_authenticated_project_scoped_compiler_proxy(
    workspace_client: TestClient,
    owner_headers: dict[str, str],
    other_user_headers: dict[str, str],
    monkeypatch,
) -> None:
    create_res = workspace_client.post(
        "/projects",
        json={"name": "Postgres Compiler Project", "description": "Real DB auth test"},
        headers=owner_headers,
    )
    assert create_res.status_code == 201
    project_id = create_res.json()["id"]

    recorded_calls: list[dict] = []

    def fake_execute(self, payload, request_id=None):
        recorded_calls.append({"payload": payload, "request_id": request_id})
        return {
            "status": "accepted",
            "stdout": "postgres-auth-ok\n",
            "stderr": "",
            "compile_output": "",
            "time": 0.05,
            "memory": 4096,
        }

    monkeypatch.setattr(
        "app.services.compiler_client.CompilerServiceClient.execute",
        fake_execute,
    )

    # Owner with valid Postgres-backed JWT + session can execute against their project
    ok_res = workspace_client.post(
        "/compiler/execute",
        json={
            "project_id": project_id,
            "language": "python",
            "source_code": "print('postgres-auth-ok')",
        },
        headers=owner_headers,
    )
    assert ok_res.status_code == 200
    assert ok_res.json()["stdout"] == "postgres-auth-ok\n"
    assert len(recorded_calls) == 1
    assert "project_id" not in recorded_calls[0]["payload"]

    # Another real authenticated Postgres user gets 403 Forbidden for owner's project
    forbidden_res = workspace_client.post(
        "/compiler/execute",
        json={
            "project_id": project_id,
            "language": "python",
            "source_code": "print('hijack')",
        },
        headers=other_user_headers,
    )
    assert forbidden_res.status_code == 403

    # Non-existent project returns 404 Not Found
    missing_res = workspace_client.post(
        "/compiler/execute",
        json={
            "project_id": 999999999,
            "language": "python",
            "source_code": "print('missing')",
        },
        headers=owner_headers,
    )
    assert missing_res.status_code == 404
    assert len(recorded_calls) == 1


def test_postgres_compiler_rbac_for_editor_viewer_standalone_and_batch(
    workspace_client: TestClient,
    workspace_db,
    workspace_settings,
    owner_headers: dict[str, str],
    monkeypatch,
) -> None:
    from app.integrations.backend_contracts import ProjectRole
    from app.models.project_member import ProjectMember
    from tests.conftest import issue_auth_headers

    viewer_user, viewer_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="Compiler Viewer",
        email="comp-viewer@example.com",
        google_id="google-comp-viewer",
    )
    editor_user, editor_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="Compiler Editor",
        email="comp-editor@example.com",
        google_id="google-comp-editor",
    )
    _stranger, stranger_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="Compiler Stranger",
        email="comp-stranger@example.com",
        google_id="google-comp-stranger",
    )

    proj = workspace_client.post(
        "/projects",
        json={"name": "Shared Compiler Project"},
        headers=owner_headers,
    ).json()
    project_id = proj["id"]
    owner_id = proj["owner_id"]

    other_proj_id = workspace_client.post(
        "/projects",
        json={"name": "Unshared Project"},
        headers=owner_headers,
    ).json()["id"]

    workspace_db.add_all(
        [
            ProjectMember(
                project_id=project_id,
                user_id=viewer_user.id,
                role=ProjectRole.VIEWER.value,
                invited_by=owner_id,
            ),
            ProjectMember(
                project_id=project_id,
                user_id=editor_user.id,
                role=ProjectRole.EDITOR.value,
                invited_by=owner_id,
            ),
        ]
    )
    workspace_db.flush()

    monkeypatch.setattr(
        "app.services.compiler_client.CompilerServiceClient.execute",
        lambda _self, payload, request_id=None: {
            "status": "accepted",
            "stdout": "ok\n",
            "stderr": "",
            "compile_output": "",
            "time": 0.01,
            "memory": 1024,
        },
    )
    import itertools

    async_job_seq = itertools.count(1)
    monkeypatch.setattr(
        "app.services.compiler_client.CompilerServiceClient.submit_async",
        lambda _self, payload, request_id=None: {
            "job_id": f"job-{payload['language']}-{next(async_job_seq)}",
            "status": "queued",
            "language": payload["language"],
            "mode": "single_file",
            "created_at": 1000.0,
        },
    )
    monkeypatch.setattr(
        "app.services.compiler_client.CompilerServiceClient.execute_batch",
        lambda _self, payload, request_id=None: {
            "total": len(payload["items"]),
            "succeeded": len(payload["items"]),
            "failed": 0,
            "skipped": 0,
            "results": [],
        },
    )
    monkeypatch.setattr(
        "app.services.compiler_client.CompilerServiceClient.debug",
        lambda _self, payload, request_id=None: {"events": []},
    )

    # Owner and Editor succeed across execute, execute/async, execute/batch, and debug
    for headers in (owner_headers, editor_headers):
        assert (
            workspace_client.post(
                "/compiler/execute",
                json={"project_id": project_id, "language": "python", "source_code": "print(1)"},
                headers=headers,
            ).status_code
            == 200
        )
        assert (
            workspace_client.post(
                "/compiler/execute/async",
                json={"project_id": project_id, "language": "python", "source_code": "print(1)"},
                headers=headers,
            ).status_code
            == 202
        )
        assert (
            workspace_client.post(
                "/compiler/execute/batch",
                json={
                    "items": [
                        {"project_id": project_id, "language": "python", "source_code": "print(1)"},
                        {"project_id": None, "language": "python", "source_code": "print(2)"},
                    ]
                },
                headers=headers,
            ).status_code
            == 200
        )
        assert (
            workspace_client.post(
                "/compiler/debug",
                json={"project_id": project_id, "language": "python", "source_code": "x = 1"},
                headers=headers,
            ).status_code
            == 200
        )

    # Viewer and Stranger receive 403 on all 4 project-scoped endpoints
    for headers in (viewer_headers, stranger_headers):
        assert (
            workspace_client.post(
                "/compiler/execute",
                json={"project_id": project_id, "language": "python", "source_code": "print(1)"},
                headers=headers,
            ).status_code
            == 403
        )
        assert (
            workspace_client.post(
                "/compiler/execute/async",
                json={"project_id": project_id, "language": "python", "source_code": "print(1)"},
                headers=headers,
            ).status_code
            == 403
        )
        assert (
            workspace_client.post(
                "/compiler/execute/batch",
                json={"items": [{"project_id": project_id, "language": "python", "source_code": "print(1)"}]},
                headers=headers,
            ).status_code
            == 403
        )
        assert (
            workspace_client.post(
                "/compiler/debug",
                json={"project_id": project_id, "language": "python", "source_code": "x = 1"},
                headers=headers,
            ).status_code
            == 403
        )

    # Standalone execution (project_id=None) remains available to Viewer
    assert (
        workspace_client.post(
            "/compiler/execute",
            json={"language": "python", "source_code": "print('standalone')"},
            headers=viewer_headers,
        ).status_code
        == 200
    )

    # Mixed batch where second item references an unshared project fails (403)
    assert (
        workspace_client.post(
            "/compiler/execute/batch",
            json={
                "items": [
                    {"project_id": project_id, "language": "python", "source_code": "print(1)"},
                    {"project_id": other_proj_id, "language": "python", "source_code": "print(2)"},
                ]
            },
            headers=editor_headers,
        ).status_code
        == 403
    )


def test_postgres_persistent_compiler_job_ownership_and_fail_closed(
    workspace_settings,
    monkeypatch,
) -> None:
    import uuid

    from fastapi import FastAPI
    from sqlalchemy.exc import SQLAlchemyError

    from app.database import get_db, get_settings
    from app.database.session import SessionLocal
    from app.models.compiler_job import CompilerJob
    from app.models.user import User
    from app.routes.compiler import router as compiler_router
    from tests.conftest import issue_auth_headers

    created_user_ids: list[int] = []
    job_id = f"pg-job-{uuid.uuid4().hex}"

    try:
        with SessionLocal() as db1:
            creator, creator_headers = issue_auth_headers(
                db1,
                workspace_settings,
                name="Job Creator",
                email=f"job-creator-{uuid.uuid4().hex[:8]}@example.com",
                google_id=f"google-jc-{uuid.uuid4().hex[:8]}",
            )
            other, other_headers = issue_auth_headers(
                db1,
                workspace_settings,
                name="Job Other",
                email=f"job-other-{uuid.uuid4().hex[:8]}@example.com",
                google_id=f"google-jo-{uuid.uuid4().hex[:8]}",
            )
            created_user_ids.extend([creator.id, other.id])
            db1.commit()

        monkeypatch.setattr(
            "app.services.compiler_client.CompilerServiceClient.submit_async",
            lambda _self, payload, request_id=None: {
                "job_id": job_id,
                "status": "queued",
                "language": payload["language"],
                "mode": "single_file",
                "created_at": 1000.0,
            },
        )
        status_calls: list[str] = []

        def _fake_status(_self, jid: str, request_id=None):
            status_calls.append(jid)
            return {
                "job_id": jid,
                "language": "python",
                "mode": "single_file",
                "status": "completed",
                "created_at": 1000.0,
                "started_at": 1000.1,
                "completed_at": 1000.2,
                "error": None,
                "result": {
                    "status": "accepted",
                    "stdout": "multi-worker-ok\n",
                    "stderr": "",
                    "compile_output": "",
                    "time": 0.02,
                    "memory": 2048,
                },
            }

        monkeypatch.setattr(
            "app.services.compiler_client.CompilerServiceClient.get_job_status",
            _fake_status,
        )

        # Worker 1 submits async job using its own SessionLocal() context
        worker1_app = FastAPI()
        worker1_app.include_router(compiler_router)
        worker1_app.dependency_overrides[get_settings] = lambda: workspace_settings

        def _worker1_db():
            with SessionLocal() as s:
                yield s

        worker1_app.dependency_overrides[get_db] = _worker1_db
        with TestClient(worker1_app) as client1:
            sub_res = client1.post(
                "/compiler/execute/async",
                json={"language": "python", "source_code": "print('hi')"},
                headers=creator_headers,
            )
            assert sub_res.status_code == 202
            assert sub_res.json()["job_id"] == job_id

        # Worker 2 (separate FastAPI app + independent SessionLocal) resolves ownership from PostgreSQL
        worker2_app = FastAPI()
        worker2_app.include_router(compiler_router)
        worker2_app.dependency_overrides[get_settings] = lambda: workspace_settings

        def _worker2_db():
            with SessionLocal() as s:
                yield s

        worker2_app.dependency_overrides[get_db] = _worker2_db
        with TestClient(worker2_app) as client2:
            ok_poll = client2.get(f"/compiler/executions/{job_id}", headers=creator_headers)
            assert ok_poll.status_code == 200
            assert ok_poll.json()["result"]["stdout"] == "multi-worker-ok\n"

            # Other user and missing job_id fail closed without forwarding to compiler
            other_poll = client2.get(f"/compiler/executions/{job_id}", headers=other_headers)
            assert other_poll.status_code == 403
            missing_poll = client2.get("/compiler/executions/nonexistent-job-id", headers=creator_headers)
            assert missing_poll.status_code == 403
            assert status_calls == [job_id]

        # DB lookup error fails closed (503) without forwarding to compiler
        failing_app = FastAPI()
        failing_app.include_router(compiler_router)
        failing_app.dependency_overrides[get_settings] = lambda: workspace_settings

        class _FailingDb:
            def scalar(self, *args, **kwargs):
                return SessionLocal().scalar(*args, **kwargs)

            def get(self, model, key):
                if model is CompilerJob:
                    raise SQLAlchemyError("simulated db failure")
                with SessionLocal() as s:
                    return s.get(model, key)

            def add(self, _obj):
                return None

            def commit(self):
                raise SQLAlchemyError("simulated commit failure")

            def rollback(self):
                return None

        failing_app.dependency_overrides[get_db] = lambda: _FailingDb()
        with TestClient(failing_app) as fail_client:
            db_err_poll = fail_client.get(f"/compiler/executions/{job_id}", headers=creator_headers)
            assert db_err_poll.status_code == 503
            assert status_calls == [job_id]

            # Submission fails safely (503) if ownership persistence fails
            db_err_submit = fail_client.post(
                "/compiler/execute/async",
                json={"language": "python", "source_code": "print('fail')"},
                headers=creator_headers,
            )
            assert db_err_submit.status_code == 503
    finally:
        if created_user_ids:
            with SessionLocal() as cleanup_db:
                for uid in created_user_ids:
                    u = cleanup_db.get(User, uid)
                    if u is not None:
                        cleanup_db.delete(u)
                cleanup_db.commit()
