"""Integration tests covering closed GAP-FB-05/06/07/08 and GAP-24-04 endpoints."""

from __future__ import annotations

from fastapi.testclient import TestClient


def test_patch_me_and_register_github_handle_persisted(
    workspace_client: TestClient,
    owner_headers: dict[str, str],
) -> None:
    res = workspace_client.patch(
        "/auth/me",
        json={
            "name": "Updated Owner",
            "profile_image": "https://example.com/avatar.png",
            "github": "@updated-dev",
        },
        headers=owner_headers,
    )
    assert res.status_code == 200
    body = res.json()
    assert body["name"] == "Updated Owner"
    assert body["profile_image"] == "https://example.com/avatar.png"
    assert body["github"] == "updated-dev"

    me_res = workspace_client.get("/auth/me", headers=owner_headers)
    assert me_res.status_code == 200
    assert me_res.json()["github"] == "updated-dev"
    assert me_res.json()["name"] == "Updated Owner"

    # Reject invalid GitHub handle or invalid profile URL cleanly
    assert (
        workspace_client.patch(
            "/auth/me",
            json={"github": "invalid/handle"},
            headers=owner_headers,
        ).status_code
        == 422
    )
    assert (
        workspace_client.patch(
            "/auth/me",
            json={"profile_image": "javascript:alert(1)"},
            headers=owner_headers,
        ).status_code
        == 422
    )


def test_projects_search_query_and_file_expected_version_concurrency(
    workspace_client: TestClient,
    owner_headers: dict[str, str],
) -> None:
    p1 = workspace_client.post(
        "/projects",
        json={"name": "Alpha Python", "description": "FastAPI backend"},
        headers=owner_headers,
    ).json()
    p2 = workspace_client.post(
        "/projects",
        json={"name": "Beta Go", "description": "CLI runner"},
        headers=owner_headers,
    ).json()

    filtered = workspace_client.get("/projects?q=alpha", headers=owner_headers)
    assert filtered.status_code == 200
    assert [p["id"] for p in filtered.json()] == [p1["id"]]

    by_desc = workspace_client.get("/projects?q=runner", headers=owner_headers)
    assert by_desc.status_code == 200
    assert [p["id"] for p in by_desc.json()] == [p2["id"]]

    created_file = workspace_client.post(
        f"/projects/{p1['id']}/files",
        json={"name": "main.py", "language": "python", "content": "print(1)"},
        headers=owner_headers,
    ).json()
    assert created_file["version"] == 1

    # Optimistic concurrency update succeeds and increments version
    updated = workspace_client.patch(
        f"/projects/{p1['id']}/files/{created_file['id']}",
        json={"content": "print(2)", "expected_version": 1},
        headers=owner_headers,
    )
    assert updated.status_code == 200
    assert updated.json()["version"] == 2

    # Stale expected_version is rejected with 409 Conflict
    stale = workspace_client.patch(
        f"/projects/{p1['id']}/files/{created_file['id']}",
        json={"content": "print(3)", "expected_version": 1},
        headers=owner_headers,
    )
    assert stale.status_code == 409

    # File security rejects null bytes in FileCreate / FileUpdate
    bad_content = workspace_client.patch(
        f"/projects/{p1['id']}/files/{created_file['id']}",
        json={"content": "bad\x00byte", "expected_version": 2},
        headers=owner_headers,
    )
    assert bad_content.status_code == 400


def test_activity_achievements_and_assistant_routes(
    workspace_client: TestClient,
    owner_headers: dict[str, str],
) -> None:
    proj = workspace_client.post(
        "/projects",
        json={"name": "Telemetry Project"},
        headers=owner_headers,
    ).json()
    workspace_client.post(
        f"/projects/{proj['id']}/files",
        json={"name": "app.py", "language": "python", "content": "print('hi')"},
        headers=owner_headers,
    )

    act = workspace_client.get("/activity", headers=owner_headers)
    assert act.status_code == 200
    items = act.json()
    assert any(item["type"] == "project_created" for item in items)
    assert any(item["type"] == "file_saved" for item in items)

    ach = workspace_client.get("/achievements", headers=owner_headers)
    assert ach.status_code == 200
    achievements = ach.json()
    assert len(achievements) == 6
    first_proj = next(a for a in achievements if a["id"] == "first-project")
    assert first_proj["unlocked"] is True

    chat = workspace_client.post(
        "/assistant/chat",
        json={
            "prompt": "Debug my function",
            "action": "Debug code",
            "file_name": "app.py",
            "language": "python",
            "selected_code": "def f():\n    return (1 + 2",
        },
        headers=owner_headers,
    )
    assert chat.status_code == 200
    chat_body = chat.json()
    assert chat_body["mode"] in {"llm", "static-analysis"}
    assert "UI-only placeholder" not in chat_body["reply"]
    assert any("Unclosed '('" in d["message"] for d in chat_body["diagnostics"])


def test_achievements_empty_and_projected_without_loading_file_content(
    workspace_client: TestClient,
    owner_headers: dict[str, str],
) -> None:
    from sqlalchemy import event

    from app.database import engine

    # Empty project list returns 6 locked achievements with current == 0
    empty_ach = workspace_client.get("/achievements", headers=owner_headers)
    assert empty_ach.status_code == 200
    empty_items = empty_ach.json()
    assert len(empty_items) == 6
    assert all(item["unlocked"] is False and item["current"] == 0 for item in empty_items)

    # Multiple projects + large file content
    p1 = workspace_client.post(
        "/projects",
        json={"name": "Ach Proj 1"},
        headers=owner_headers,
    ).json()
    p2 = workspace_client.post(
        "/projects",
        json={"name": "Ach Proj 2"},
        headers=owner_headers,
    ).json()
    workspace_client.post(
        f"/projects/{p1['id']}/files",
        json={"name": "big.py", "language": "python", "content": "x" * 50_000},
        headers=owner_headers,
    )
    workspace_client.post(
        f"/projects/{p2['id']}/files",
        json={"name": "app.js", "language": "javascript", "content": "console.log(1);"},
        headers=owner_headers,
    )

    executed_sql: list[str] = []

    def _capture_sql(_conn, _cursor, statement, _parameters, _context, _executemany):
        executed_sql.append(statement)

    event.listen(engine, "before_cursor_execute", _capture_sql)
    try:
        ach = workspace_client.get("/achievements", headers=owner_headers)
    finally:
        event.remove(engine, "before_cursor_execute", _capture_sql)

    assert ach.status_code == 200
    by_id = {item["id"]: item for item in ach.json()}
    assert by_id["first-project"]["current"] == 1
    assert by_id["first-project"]["unlocked"] is True
    assert by_id["project-builder"]["current"] == 2
    assert by_id["code-author"]["current"] == 2
    assert by_id["polyglot-explorer"]["current"] == 2

    file_queries = [sql for sql in executed_sql if "FROM files" in sql]
    assert file_queries, "Expected query against files table"
    assert all("files.content" not in sql for sql in file_queries)
