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
