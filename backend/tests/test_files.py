from fastapi.testclient import TestClient
import pytest
from sqlalchemy.orm import Session

from app.database import Settings
from app.integrations.backend_contracts import ProjectRole
from app.models.project_member import ProjectMember
from tests.conftest import issue_auth_headers


def _setup_project_and_folders(
    client: TestClient,
    headers: dict[str, str],
) -> tuple[int, int, int]:
    project_id = client.post("/projects", json={"name": "Code Repo"}, headers=headers).json()["id"]
    src_id = client.post(
        f"/projects/{project_id}/folders",
        json={"name": "src"},
        headers=headers,
    ).json()["id"]
    tests_id = client.post(
        f"/projects/{project_id}/folders",
        json={"name": "tests"},
        headers=headers,
    ).json()["id"]
    return project_id, src_id, tests_id


def test_files_require_authentication_and_ownership(
    workspace_client: TestClient,
    owner_headers: dict[str, str],
    other_user_headers: dict[str, str],
) -> None:
    project_id, src_id, _tests_id = _setup_project_and_folders(workspace_client, owner_headers)
    file_id = workspace_client.post(
        f"/projects/{project_id}/files",
        json={"name": "main.py", "language": "python", "folder_id": src_id},
        headers=owner_headers,
    ).json()["id"]

    # Unauthenticated
    assert workspace_client.get(f"/projects/{project_id}/files").status_code == 401
    assert (
        workspace_client.post(
            f"/projects/{project_id}/files",
            json={"name": "a.py", "language": "python"},
        ).status_code
        == 401
    )

    # Another user forbidden (including POST create)
    assert (
        workspace_client.post(
            f"/projects/{project_id}/files",
            json={"name": "evil.py", "language": "python"},
            headers=other_user_headers,
        ).status_code
        == 403
    )
    assert workspace_client.get(f"/projects/{project_id}/files", headers=other_user_headers).status_code == 403
    assert workspace_client.get(f"/projects/{project_id}/files/{file_id}", headers=other_user_headers).status_code == 403
    assert (
        workspace_client.patch(
            f"/projects/{project_id}/files/{file_id}",
            json={"content": "pwned", "expected_version": 1},
            headers=other_user_headers,
        ).status_code
        == 403
    )
    assert (
        workspace_client.patch(
            f"/projects/{project_id}/files/{file_id}/move",
            json={"folder_id": None},
            headers=other_user_headers,
        ).status_code
        == 403
    )
    assert workspace_client.delete(f"/projects/{project_id}/files/{file_id}", headers=other_user_headers).status_code == 403


def test_file_create_list_retrieve_update_move_and_delete(
    workspace_client: TestClient,
    owner_headers: dict[str, str],
) -> None:
    project_id, src_id, tests_id = _setup_project_and_folders(workspace_client, owner_headers)

    # Create file with nullable content (None) at root
    readme_res = workspace_client.post(
        f"/projects/{project_id}/files",
        json={"name": "README.md", "language": "markdown", "content": None},
        headers=owner_headers,
    )
    assert readme_res.status_code == 201
    readme = readme_res.json()
    assert readme["file_path"] == "README.md"
    assert readme["content"] is None

    # Create empty file ("") inside src/
    app_res = workspace_client.post(
        f"/projects/{project_id}/files",
        json={
            "name": "app.py",
            "language": "python",
            "folder_id": src_id,
            "file_path": "src/app.py",
            "content": "",
        },
        headers=owner_headers,
    )
    assert app_res.status_code == 201
    app_file = app_res.json()
    app_id = app_file["id"]
    assert app_file["file_path"] == "src/app.py"
    assert app_file["content"] == ""

    # List returns summaries without content
    list_res = workspace_client.get(f"/projects/{project_id}/files", headers=owner_headers)
    assert list_res.status_code == 200
    assert [f["file_path"] for f in list_res.json()] == ["README.md", "src/app.py"]
    assert "content" not in list_res.json()[0]

    # Update name and content (version 1 -> 2)
    update_res = workspace_client.patch(
        f"/projects/{project_id}/files/{app_id}",
        json={"name": "main.py", "content": "print('hello')", "expected_version": 1},
        headers=owner_headers,
    )
    assert update_res.status_code == 200
    assert update_res.json()["name"] == "main.py"
    assert update_res.json()["file_path"] == "src/main.py"
    assert update_res.json()["content"] == "print('hello')"
    assert update_res.json()["version"] == 2

    # Omitting content when updating language preserves existing content (version 2 -> 3)
    lang_res = workspace_client.patch(
        f"/projects/{project_id}/files/{app_id}",
        json={"language": "python3", "expected_version": 2},
        headers=owner_headers,
    )
    assert lang_res.status_code == 200
    assert lang_res.json()["language"] == "python3"
    assert lang_res.json()["content"] == "print('hello')"
    assert lang_res.json()["version"] == 3

    # Update content to empty string ("") (version 3 -> 4)
    empty_res = workspace_client.patch(
        f"/projects/{project_id}/files/{app_id}",
        json={"content": "", "expected_version": 3},
        headers=owner_headers,
    )
    assert empty_res.status_code == 200
    assert empty_res.json()["content"] == ""
    assert empty_res.json()["version"] == 4

    # Explicitly update content to null (None) (version 4 -> 5)
    null_res = workspace_client.patch(
        f"/projects/{project_id}/files/{app_id}",
        json={"content": None, "expected_version": 4},
        headers=owner_headers,
    )
    assert null_res.status_code == 200
    assert null_res.json()["content"] is None
    assert null_res.json()["version"] == 5

    # Explicit null for non-nullable name / language rejected (422)
    assert (
        workspace_client.patch(
            f"/projects/{project_id}/files/{app_id}",
            json={"name": None, "expected_version": 5},
            headers=owner_headers,
        ).status_code
        == 422
    )
    assert (
        workspace_client.patch(
            f"/projects/{project_id}/files/{app_id}",
            json={"language": None, "expected_version": 5},
            headers=owner_headers,
        ).status_code
        == 422
    )

    # Restore content before subsequent move/get checks (version 5 -> 6)
    assert (
        workspace_client.patch(
            f"/projects/{project_id}/files/{app_id}",
            json={"content": "print('hello')", "expected_version": 5},
            headers=owner_headers,
        ).status_code
        == 200
    )

    # Move file to tests/
    move_res = workspace_client.patch(
        f"/projects/{project_id}/files/{app_id}/move",
        json={"folder_id": tests_id},
        headers=owner_headers,
    )
    assert move_res.status_code == 200
    assert move_res.json()["folder_id"] == tests_id
    assert move_res.json()["file_path"] == "tests/main.py"

    # Move file back to project root (folder_id=None)
    move_root_res = workspace_client.patch(
        f"/projects/{project_id}/files/{app_id}/move",
        json={"folder_id": None},
        headers=owner_headers,
    )
    assert move_root_res.status_code == 200
    assert move_root_res.json()["folder_id"] is None
    assert move_root_res.json()["file_path"] == "main.py"

    # Retrieve detail & delete
    get_res = workspace_client.get(f"/projects/{project_id}/files/{app_id}", headers=owner_headers)
    assert get_res.status_code == 200
    assert get_res.json()["content"] == "print('hello')"

    del_res = workspace_client.delete(f"/projects/{project_id}/files/{app_id}", headers=owner_headers)
    assert del_res.status_code == 204
    assert workspace_client.get(f"/projects/{project_id}/files/{app_id}", headers=owner_headers).status_code == 404


def test_file_validation_duplicates_and_cross_project_protection(
    workspace_client: TestClient,
    owner_headers: dict[str, str],
) -> None:
    project_1, src_1, tests_1 = _setup_project_and_folders(workspace_client, owner_headers)
    project_2, src_2, _tests_2 = _setup_project_and_folders(workspace_client, owner_headers)

    # Create file in project 1 src/
    first = workspace_client.post(
        f"/projects/{project_1}/files",
        json={"name": "main.py", "language": "python", "folder_id": src_1},
        headers=owner_headers,
    )
    assert first.status_code == 201
    first_id = first.json()["id"]

    # Duplicate path in same project rejected (409)
    assert (
        workspace_client.post(
            f"/projects/{project_1}/files",
            json={"name": "main.py", "language": "python", "folder_id": src_1},
            headers=owner_headers,
        ).status_code
        == 409
    )

    # Moving onto an existing file name in destination folder rejected (409)
    workspace_client.post(
        f"/projects/{project_1}/files",
        json={"name": "main.py", "language": "python", "folder_id": tests_1},
        headers=owner_headers,
    )
    assert (
        workspace_client.patch(
            f"/projects/{project_1}/files/{first_id}/move",
            json={"folder_id": tests_1},
            headers=owner_headers,
        ).status_code
        == 409
    )

    # Mismatched file_path vs folder rejected (400)
    assert (
        workspace_client.post(
            f"/projects/{project_1}/files",
            json={
                "name": "other.py",
                "language": "python",
                "folder_id": src_1,
                "file_path": "wrong/other.py",
            },
            headers=owner_headers,
        ).status_code
        == 400
    )

    # Path traversal / invalid file_path / invalid name rejected (422)
    assert (
        workspace_client.post(
            f"/projects/{project_1}/files",
            json={"name": "a.py", "language": "python", "file_path": "../a.py"},
            headers=owner_headers,
        ).status_code
        == 422
    )
    assert (
        workspace_client.post(
            f"/projects/{project_1}/files",
            json={"name": "dir/a.py", "language": "python"},
            headers=owner_headers,
        ).status_code
        == 422
    )

    # Cross-project folder/file access rejected (404)
    assert (
        workspace_client.post(
            f"/projects/{project_1}/files",
            json={"name": "cross.py", "language": "python", "folder_id": src_2},
            headers=owner_headers,
        ).status_code
        == 404
    )
    assert (
        workspace_client.patch(
            f"/projects/{project_1}/files/{first_id}/move",
            json={"folder_id": src_2},
            headers=owner_headers,
        ).status_code
        == 404
    )
    assert (
        workspace_client.get(
            f"/projects/{project_2}/files/{first_id}",
            headers=owner_headers,
        ).status_code
        == 404
    )
    assert (
        workspace_client.get(
            f"/projects/{project_1}/files/999999",
            headers=owner_headers,
        ).status_code
        == 404
    )
    assert (
        workspace_client.post(
            "/projects/999999/files",
            json={"name": "main.py", "language": "python"},
            headers=owner_headers,
        ).status_code
        == 404
    )

    # File rename collision returns 409
    workspace_client.post(
        f"/projects/{project_1}/files",
        json={"name": "other.py", "language": "python", "folder_id": src_1},
        headers=owner_headers,
    )
    assert (
        workspace_client.patch(
            f"/projects/{project_1}/files/{first_id}",
            json={"name": "other.py", "expected_version": 1},
            headers=owner_headers,
        ).status_code
        == 409
    )

    # Excessively long resulting file path (>1024 chars) rejected
    parent_id = src_1
    for idx in range(5):
        folder_name = f"seg{idx}_" + ("a" * 200)
        parent_id = workspace_client.post(
            f"/projects/{project_1}/folders",
            json={"name": folder_name, "parent_folder_id": parent_id},
            headers=owner_headers,
        ).json()["id"]
    too_long_res = workspace_client.post(
        f"/projects/{project_1}/files",
        json={"name": "too_long.py", "language": "python", "folder_id": parent_id},
        headers=owner_headers,
    )
    assert too_long_res.status_code == 400


def test_file_rbac_permissions_and_cross_project_isolation(
    workspace_client: TestClient,
    workspace_db: Session,
    workspace_settings: Settings,
    owner_headers: dict[str, str],
) -> None:
    viewer_user, viewer_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="File Viewer",
        email="file-viewer@example.com",
        google_id="google-file-viewer",
    )
    editor_user, editor_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="File Editor",
        email="file-editor@example.com",
        google_id="google-file-editor",
    )
    _stranger, stranger_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="File Stranger",
        email="file-stranger@example.com",
        google_id="google-file-stranger",
    )

    p1 = workspace_client.post(
        "/projects",
        json={"name": "File RBAC P1"},
        headers=owner_headers,
    ).json()
    p1_id = p1["id"]
    owner_id = p1["owner_id"]
    p1_src = workspace_client.post(
        f"/projects/{p1_id}/folders",
        json={"name": "src"},
        headers=owner_headers,
    ).json()["id"]

    p2_id, p2_src, _p2_tests = _setup_project_and_folders(workspace_client, owner_headers)
    p2_file_id = workspace_client.post(
        f"/projects/{p2_id}/files",
        json={"name": "secret.py", "language": "python", "folder_id": p2_src},
        headers=owner_headers,
    ).json()["id"]

    workspace_db.add_all(
        [
            ProjectMember(
                project_id=p1_id,
                user_id=viewer_user.id,
                role=ProjectRole.VIEWER.value,
                invited_by=owner_id,
            ),
            ProjectMember(
                project_id=p1_id,
                user_id=editor_user.id,
                role=ProjectRole.EDITOR.value,
                invited_by=owner_id,
            ),
        ]
    )
    workspace_db.flush()

    # Owner creates initial file
    owner_file_id = workspace_client.post(
        f"/projects/{p1_id}/files",
        json={"name": "app.py", "language": "python", "content": "v1"},
        headers=owner_headers,
    ).json()["id"]

    # Viewer: list & read allowed; create, update, move, delete return 403
    assert workspace_client.get(f"/projects/{p1_id}/files", headers=viewer_headers).status_code == 200
    assert (
        workspace_client.get(f"/projects/{p1_id}/files/{owner_file_id}", headers=viewer_headers).status_code
        == 200
    )
    assert (
        workspace_client.post(
            f"/projects/{p1_id}/files",
            json={"name": "blocked.py", "language": "python"},
            headers=viewer_headers,
        ).status_code
        == 403
    )
    assert (
        workspace_client.patch(
            f"/projects/{p1_id}/files/{owner_file_id}",
            json={"content": "blocked", "expected_version": 1},
            headers=viewer_headers,
        ).status_code
        == 403
    )
    assert (
        workspace_client.patch(
            f"/projects/{p1_id}/files/{owner_file_id}/move",
            json={"folder_id": p1_src},
            headers=viewer_headers,
        ).status_code
        == 403
    )
    assert (
        workspace_client.delete(
            f"/projects/{p1_id}/files/{owner_file_id}",
            headers=viewer_headers,
        ).status_code
        == 403
    )

    # Non-member gets 403, missing project gets 404
    assert workspace_client.get(f"/projects/{p1_id}/files", headers=stranger_headers).status_code == 403
    assert workspace_client.get("/projects/999999/files", headers=owner_headers).status_code == 404

    # Editor: list, read, create, update, move, delete allowed
    assert workspace_client.get(f"/projects/{p1_id}/files", headers=editor_headers).status_code == 200
    assert (
        workspace_client.get(f"/projects/{p1_id}/files/{owner_file_id}", headers=editor_headers).status_code
        == 200
    )
    ed_file = workspace_client.post(
        f"/projects/{p1_id}/files",
        json={"name": "helper.py", "language": "python", "content": "x = 1"},
        headers=editor_headers,
    )
    assert ed_file.status_code == 201
    ed_file_id = ed_file.json()["id"]

    ed_upd = workspace_client.patch(
        f"/projects/{p1_id}/files/{ed_file_id}",
        json={"content": "x = 2", "expected_version": 1},
        headers=editor_headers,
    )
    assert ed_upd.status_code == 200
    assert ed_upd.json()["content"] == "x = 2"
    assert ed_upd.json()["version"] == 2

    ed_move = workspace_client.patch(
        f"/projects/{p1_id}/files/{ed_file_id}/move",
        json={"folder_id": p1_src},
        headers=editor_headers,
    )
    assert ed_move.status_code == 200
    assert ed_move.json()["file_path"] == "src/helper.py"

    # Cross-project file IDs and folder IDs remain rejected (404) for Editor
    assert (
        workspace_client.get(
            f"/projects/{p1_id}/files/{p2_file_id}",
            headers=editor_headers,
        ).status_code
        == 404
    )
    assert (
        workspace_client.post(
            f"/projects/{p1_id}/files",
            json={"name": "cross.py", "language": "python", "folder_id": p2_src},
            headers=editor_headers,
        ).status_code
        == 404
    )
    assert (
        workspace_client.patch(
            f"/projects/{p1_id}/files/{ed_file_id}/move",
            json={"folder_id": p2_src},
            headers=editor_headers,
        ).status_code
        == 404
    )

    assert (
        workspace_client.delete(
            f"/projects/{p1_id}/files/{ed_file_id}",
            headers=editor_headers,
        ).status_code
        == 204
    )


def test_file_optimistic_concurrency_route_and_missing_expected_version(
    workspace_client: TestClient,
    workspace_db: Session,
    workspace_settings: Settings,
    owner_headers: dict[str, str],
) -> None:
    from app.integrations.backend_contracts import ProjectRole
    from app.models.project_member import ProjectMember
    from tests.conftest import issue_auth_headers

    editor, editor_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="Conc Editor",
        email="conc-editor@example.com",
        google_id="google-conc-editor",
    )

    proj = workspace_client.post(
        "/projects",
        json={"name": "Optimistic File Proj"},
        headers=owner_headers,
    ).json()
    project_id = proj["id"]
    workspace_db.add(
        ProjectMember(project_id=project_id, user_id=editor.id, role=ProjectRole.EDITOR.value)
    )
    workspace_db.flush()

    created = workspace_client.post(
        f"/projects/{project_id}/files",
        json={"name": "app.py", "language": "python", "content": "v1"},
        headers=owner_headers,
    )
    assert created.status_code == 201
    assert created.json()["version"] == 1
    file_id = created.json()["id"]

    # Missing expected_version is rejected with 422 and does not modify file
    missing_ver = workspace_client.patch(
        f"/projects/{project_id}/files/{file_id}",
        json={"content": "unversioned"},
        headers=owner_headers,
    )
    assert missing_ver.status_code == 422
    current = workspace_client.get(f"/projects/{project_id}/files/{file_id}", headers=owner_headers).json()
    assert current["content"] == "v1"
    assert current["version"] == 1

    # Editor update with matching expected_version=1 succeeds -> version 2
    ok_upd = workspace_client.patch(
        f"/projects/{project_id}/files/{file_id}",
        json={"content": "v2", "expected_version": 1},
        headers=editor_headers,
    )
    assert ok_upd.status_code == 200
    assert ok_upd.json()["version"] == 2
    assert ok_upd.json()["content"] == "v2"

    # Stale update with expected_version=1 returns 409 with current_version metadata
    stale = workspace_client.patch(
        f"/projects/{project_id}/files/{file_id}",
        json={"content": "stale-v3", "expected_version": 1},
        headers=owner_headers,
    )
    assert stale.status_code == 409
    assert stale.json()["conflict"]["current_version"] == 2
    assert stale.json()["conflict"]["expected_version"] == 1


def test_file_concurrent_updates_and_delete_race_postgresql() -> None:
    from concurrent.futures import ThreadPoolExecutor
    import threading
    import uuid
    from app.database.session import SessionLocal
    from app.models.file import File
    from app.models.project import Project
    from app.models.user import User
    from app.schemas.file import FileUpdate
    from app.services import file_service
    from app.services.exceptions import ResourceConflictError, ResourceNotFoundError

    created_user_id: int | None = None
    try:
        with SessionLocal() as setup_db:
            user = User(
                name="Race Owner",
                email=f"race-upd-{uuid.uuid4().hex[:8]}@example.com",
                auth_provider="email",
                email_verified=True,
            )
            setup_db.add(user)
            setup_db.flush()
            created_user_id = user.id

            proj = Project(name="Race File Proj", owner_id=user.id)
            setup_db.add(proj)
            setup_db.flush()
            project_id = proj.id

            file_obj = File(
                name="main.py",
                file_path="main.py",
                language="python",
                content="v1",
                project_id=project_id,
            )
            setup_db.add(file_obj)
            setup_db.commit()
            file_id = file_obj.id

        # 1. Two independent sessions race to update version=1
        barrier = threading.Barrier(2)

        def _update_worker(text: str) -> str:
            with SessionLocal() as db:
                barrier.wait(timeout=5)
                try:
                    updated = file_service.update_file(
                        db,
                        project_id=project_id,
                        file_id=file_id,
                        owner_id=created_user_id,
                        data=FileUpdate(content=text, expected_version=1),
                    )
                    return f"ok:{updated.version}"
                except ResourceConflictError as exc:
                    db.rollback()
                    assert exc.details["current_version"] == 2
                    return "conflict"

        with ThreadPoolExecutor(max_workers=2) as pool:
            outcomes = [f.result() for f in (pool.submit(_update_worker, "A"), pool.submit(_update_worker, "B"))]

        assert sorted(outcomes) == ["conflict", "ok:2"]

        with SessionLocal() as check_db:
            row = check_db.get(File, file_id)
            assert row is not None
            assert row.version == 2

        # 2. Concurrent delete vs update race -> deterministic outcome, no 500
        race_barrier = threading.Barrier(2)

        def _delete_worker() -> str:
            with SessionLocal() as db:
                race_barrier.wait(timeout=5)
                file_service.delete_file(
                    db,
                    project_id=project_id,
                    file_id=file_id,
                    owner_id=created_user_id,
                )
                return "deleted"

        def _race_update_worker() -> str:
            with SessionLocal() as db:
                race_barrier.wait(timeout=5)
                try:
                    file_service.update_file(
                        db,
                        project_id=project_id,
                        file_id=file_id,
                        owner_id=created_user_id,
                        data=FileUpdate(content="after-del", expected_version=2),
                    )
                    return "updated"
                except ResourceNotFoundError:
                    db.rollback()
                    return "not_found"

        with ThreadPoolExecutor(max_workers=2) as pool:
            f_del = pool.submit(_delete_worker)
            f_upd = pool.submit(_race_update_worker)
            assert f_del.result() == "deleted"
            assert f_upd.result() in {"updated", "not_found"}
    finally:
        if created_user_id is not None:
            with SessionLocal() as cleanup_db:
                u = cleanup_db.get(User, created_user_id)
                if u is not None:
                    cleanup_db.delete(u)
                    cleanup_db.commit()


def test_file_update_returns_fresh_conflict_metadata_despite_identity_map(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import uuid
    from app.database.session import SessionLocal
    from app.integrations.sqlalchemy_workspace_store import SQLAlchemyWorkspaceStore
    from app.models.file import File
    from app.models.project import Project
    from app.models.user import User
    from app.schemas.file import FileUpdate
    from app.services import file_service
    from app.services.exceptions import ResourceConflictError

    created_user_id: int | None = None
    try:
        with SessionLocal() as setup_db:
            user = User(
                name="IdentityMap Owner",
                email=f"idmap-{uuid.uuid4().hex[:8]}@example.com",
                auth_provider="email",
                email_verified=True,
            )
            setup_db.add(user)
            setup_db.flush()
            created_user_id = user.id

            proj = Project(name="IDMap Proj", owner_id=user.id)
            setup_db.add(proj)
            setup_db.flush()
            project_id = proj.id

            file_obj = File(
                name="main.py",
                file_path="main.py",
                language="python",
                content="v1",
                project_id=project_id,
            )
            setup_db.add(file_obj)
            setup_db.commit()
            file_id = file_obj.id

        orig_get_project_file = file_service._get_project_file

        def _bump_in_other_session(db: Session, *, project_id: int, file_id: int) -> File:
            loaded = orig_get_project_file(db, project_id=project_id, file_id=file_id)
            # Concurrent WorkspaceStore edit in an independent session after identity-map load
            with SessionLocal() as other_db:
                other_store = SQLAlchemyWorkspaceStore(other_db)
                with other_store.transaction():
                    other_store.update_file(
                        project_id=project_id,
                        file_id=file_id,
                        content="v2-from-other-session",
                        update_content=True,
                        expected_version=1,
                    )
            return loaded

        monkeypatch.setattr(file_service, "_get_project_file", _bump_in_other_session)

        with SessionLocal() as db:
            with pytest.raises(ResourceConflictError) as exc_info:
                file_service.update_file(
                    db,
                    project_id=project_id,
                    file_id=file_id,
                    owner_id=created_user_id,
                    data=FileUpdate(content="stale-v1", expected_version=1),
                )
            assert exc_info.value.details["expected_version"] == 1
            assert exc_info.value.details["current_version"] == 2
    finally:
        if created_user_id is not None:
            with SessionLocal() as cleanup_db:
                u = cleanup_db.get(User, created_user_id)
                if u is not None:
                    cleanup_db.delete(u)
                    cleanup_db.commit()
