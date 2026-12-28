from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.orm import Session

from app.database import Settings, engine
from app.models import File, Folder, Project, ProjectMember, User
from tests.conftest import issue_auth_headers


def _seed_pagination_data(db: Session, owner_id: int) -> tuple[list[Project], Project]:
    projects: list[Project] = []
    for idx in range(5):
        p = Project(name=f"Paginated Project {idx}", owner_id=owner_id)
        db.add(p)
        projects.append(p)
    db.flush()

    target = projects[0]
    for idx in range(5):
        db.add(Folder(name=f"dir_{idx:02d}", project_id=target.id, parent_folder_id=None))
        db.add(
            File(
                name=f"file_{idx:02d}.py",
                file_path=f"file_{idx:02d}.py",
                language="python",
                content=f"x = {idx}",
                project_id=target.id,
                folder_id=None,
            )
        )
    for idx in range(5):
        collab = User(
            name=f"Collab {idx}",
            email=f"collab-{idx}@example.com",
            google_id=f"google-collab-{idx}",
        )
        db.add(collab)
        db.flush()
        db.add(
            ProjectMember(
                project_id=target.id,
                user_id=collab.id,
                role="viewer",
                invited_by=owner_id,
            )
        )
    db.commit()
    return projects, target


def _assert_paginated_endpoint(
    client: TestClient,
    url: str,
    headers: dict[str, str],
    *,
    expected_total: int,
    id_field: str = "id",
) -> None:
    # 1. Default (limit omitted) -> full array, no X-Total-Count
    full_resp = client.get(url, headers=headers)
    assert full_resp.status_code == 200
    assert "x-total-count" not in full_resp.headers
    full_items = full_resp.json()
    assert isinstance(full_items, list)
    assert len(full_items) == expected_total

    # 2. Adjacent pages (limit=2) -> no duplicates, final page has remainder
    page1 = client.get(f"{url}?limit=2&offset=0", headers=headers)
    page2 = client.get(f"{url}?limit=2&offset=2", headers=headers)
    page3 = client.get(f"{url}?limit=2&offset=4", headers=headers)

    for resp in (page1, page2, page3):
        assert resp.status_code == 200
        assert resp.headers.get("x-total-count") == str(expected_total)

    ids1 = [item[id_field] for item in page1.json()]
    ids2 = [item[id_field] for item in page2.json()]
    ids3 = [item[id_field] for item in page3.json()]
    assert len(ids1) == 2
    assert len(ids2) == 2
    assert len(ids3) == 1
    assert ids1 + ids2 + ids3 == [item[id_field] for item in full_items]
    assert len(set(ids1 + ids2 + ids3)) == expected_total

    # 3. Offset without limit
    offset_only = client.get(f"{url}?offset=3", headers=headers)
    assert offset_only.status_code == 200
    assert "x-total-count" not in offset_only.headers
    assert len(offset_only.json()) == expected_total - 3

    # 4. Offset beyond available records
    beyond = client.get(f"{url}?limit=10&offset=50", headers=headers)
    assert beyond.status_code == 200
    assert beyond.headers.get("x-total-count") == str(expected_total)
    assert beyond.json() == []

    # 5. Validation bounds -> 422
    assert client.get(f"{url}?limit=0", headers=headers).status_code == 422
    assert client.get(f"{url}?limit=201", headers=headers).status_code == 422
    assert client.get(f"{url}?offset=-1", headers=headers).status_code == 422


def test_pagination_across_all_four_list_endpoints(
    workspace_client: TestClient,
    workspace_db: Session,
    workspace_settings: Settings,
) -> None:
    owner, headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="Pagination Owner",
        email="pag-owner@example.com",
        google_id="google-pag-owner",
    )
    _, target = _seed_pagination_data(workspace_db, owner.id)

    _assert_paginated_endpoint(
        workspace_client,
        "/projects",
        headers,
        expected_total=5,
    )
    _assert_paginated_endpoint(
        workspace_client,
        f"/projects/{target.id}/folders",
        headers,
        expected_total=5,
    )
    _assert_paginated_endpoint(
        workspace_client,
        f"/projects/{target.id}/files",
        headers,
        expected_total=5,
    )
    _assert_paginated_endpoint(
        workspace_client,
        f"/projects/{target.id}/members",
        headers,
        expected_total=5,
        id_field="user_id",
    )


def test_pagination_authorization_empty_set_and_sql_count_behavior(
    workspace_client: TestClient,
    workspace_db: Session,
    workspace_settings: Settings,
) -> None:
    owner, owner_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="Owner",
        email="pag-auth-owner@example.com",
        google_id="google-pag-auth-owner",
    )
    _outsider, outsider_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="Outsider",
        email="pag-auth-outsider@example.com",
        google_id="google-pag-auth-outsider",
    )
    empty_project = Project(name="Empty Project", owner_id=owner.id)
    workspace_db.add(empty_project)
    workspace_db.commit()
    workspace_db.refresh(empty_project)

    # Empty result sets
    for suffix in ("folders", "files", "members"):
        resp = workspace_client.get(
            f"/projects/{empty_project.id}/{suffix}?limit=10&offset=0",
            headers=owner_headers,
        )
        assert resp.status_code == 200
        assert resp.headers.get("x-total-count") == "0"
        assert resp.json() == []

        # Non-members remain blocked with 403
        forbidden = workspace_client.get(
            f"/projects/{empty_project.id}/{suffix}?limit=10&offset=0",
            headers=outsider_headers,
        )
        assert forbidden.status_code == 403

    # Verify COUNT is skipped when limit is omitted, and SQL LIMIT/OFFSET is used when supplied
    executed_sql: list[str] = []

    def _capture_sql(_conn, _cursor, statement, _parameters, _context, _executemany):
        executed_sql.append(statement)

    event.listen(engine, "before_cursor_execute", _capture_sql)
    try:
        workspace_client.get(f"/projects/{empty_project.id}/files", headers=owner_headers)
        no_limit_sql = list(executed_sql)
        executed_sql.clear()

        workspace_client.get(
            f"/projects/{empty_project.id}/files?limit=5&offset=1",
            headers=owner_headers,
        )
        with_limit_sql = list(executed_sql)
    finally:
        event.remove(engine, "before_cursor_execute", _capture_sql)

    assert not any("count(" in sql.lower() for sql in no_limit_sql)
    assert any("count(" in sql.lower() for sql in with_limit_sql)
    assert any("limit" in sql.lower() and "offset" in sql.lower() for sql in with_limit_sql)
