from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.database import Settings
from app.integrations.backend_contracts import ProjectRole
from app.models.project_member import ProjectMember
from tests.conftest import issue_auth_headers


def _create_project(client: TestClient, headers: dict[str, str], name: str = "Workspace") -> int:
    res = client.post("/projects", json={"name": name}, headers=headers)
    assert res.status_code == 201
    return res.json()["id"]


def test_folders_require_authentication_and_ownership(
    workspace_client: TestClient,
    owner_headers: dict[str, str],
    other_user_headers: dict[str, str],
) -> None:
    project_id = _create_project(workspace_client, owner_headers)
    root_folder = workspace_client.post(
        f"/projects/{project_id}/folders",
        json={"name": "src"},
        headers=owner_headers,
    ).json()
    folder_id = root_folder["id"]

    # Unauthenticated
    assert workspace_client.get(f"/projects/{project_id}/folders").status_code == 401
    assert (
        workspace_client.post(f"/projects/{project_id}/folders", json={"name": "lib"}).status_code
        == 401
    )

    # Another user forbidden (including POST create)
    assert (
        workspace_client.post(
            f"/projects/{project_id}/folders",
            json={"name": "intruder"},
            headers=other_user_headers,
        ).status_code
        == 403
    )
    assert (
        workspace_client.get(
            f"/projects/{project_id}/folders/{folder_id}",
            headers=other_user_headers,
        ).status_code
        == 403
    )
    assert (
        workspace_client.patch(
            f"/projects/{project_id}/folders/{folder_id}",
            json={"name": "hacked"},
            headers=other_user_headers,
        ).status_code
        == 403
    )
    assert (
        workspace_client.delete(
            f"/projects/{project_id}/folders/{folder_id}",
            headers=other_user_headers,
        ).status_code
        == 403
    )


def test_nested_folder_crud_rename_syncs_file_paths_and_cascades_delete(
    workspace_client: TestClient,
    owner_headers: dict[str, str],
) -> None:
    project_id = _create_project(workspace_client, owner_headers)

    src_res = workspace_client.post(
        f"/projects/{project_id}/folders",
        json={"name": "src"},
        headers=owner_headers,
    )
    assert src_res.status_code == 201
    src_id = src_res.json()["id"]

    utils_res = workspace_client.post(
        f"/projects/{project_id}/folders",
        json={"name": "utils", "parent_folder_id": src_id},
        headers=owner_headers,
    )
    assert utils_res.status_code == 201
    utils_id = utils_res.json()["id"]
    assert utils_res.json()["parent_folder_id"] == src_id

    # Create file inside nested folder
    file_res = workspace_client.post(
        f"/projects/{project_id}/files",
        json={
            "name": "helpers.py",
            "language": "python",
            "folder_id": utils_id,
            "content": "def ok(): return True",
        },
        headers=owner_headers,
    )
    assert file_res.status_code == 201
    file_id = file_res.json()["id"]
    assert file_res.json()["file_path"] == "src/utils/helpers.py"

    # List and retrieve folder
    listed = workspace_client.get(f"/projects/{project_id}/folders", headers=owner_headers)
    assert listed.status_code == 200
    assert {f["name"] for f in listed.json()} == {"src", "utils"}

    detail = workspace_client.get(
        f"/projects/{project_id}/folders/{utils_id}",
        headers=owner_headers,
    )
    assert detail.status_code == 200
    assert detail.json()["name"] == "utils"

    # Rename parent folder and verify descendant file_path updates
    rename_res = workspace_client.patch(
        f"/projects/{project_id}/folders/{src_id}",
        json={"name": "core"},
        headers=owner_headers,
    )
    assert rename_res.status_code == 200
    assert rename_res.json()["name"] == "core"

    updated_file = workspace_client.get(
        f"/projects/{project_id}/files/{file_id}",
        headers=owner_headers,
    )
    assert updated_file.status_code == 200
    assert updated_file.json()["file_path"] == "core/utils/helpers.py"

    # Delete parent folder cascades to nested folder and file
    del_res = workspace_client.delete(
        f"/projects/{project_id}/folders/{src_id}",
        headers=owner_headers,
    )
    assert del_res.status_code == 204
    assert workspace_client.get(f"/projects/{project_id}/folders", headers=owner_headers).json() == []
    assert workspace_client.get(f"/projects/{project_id}/files", headers=owner_headers).json() == []


def test_folder_duplicate_names_invalid_hierarchy_and_cross_project_isolation(
    workspace_client: TestClient,
    owner_headers: dict[str, str],
) -> None:
    project_1 = _create_project(workspace_client, owner_headers, name="Project 1")
    project_2 = _create_project(workspace_client, owner_headers, name="Project 2")

    # Duplicate root folder name rejected (409)
    assert (
        workspace_client.post(
            f"/projects/{project_1}/folders",
            json={"name": "src"},
            headers=owner_headers,
        ).status_code
        == 201
    )
    assert (
        workspace_client.post(
            f"/projects/{project_1}/folders",
            json={"name": "src"},
            headers=owner_headers,
        ).status_code
        == 409
    )

    p1_src = workspace_client.get(f"/projects/{project_1}/folders", headers=owner_headers).json()[0]["id"]
    p1_child = workspace_client.post(
        f"/projects/{project_1}/folders",
        json={"name": "sub", "parent_folder_id": p1_src},
        headers=owner_headers,
    ).json()["id"]

    # Duplicate subfolder name in same parent rejected (409)
    assert (
        workspace_client.post(
            f"/projects/{project_1}/folders",
            json={"name": "sub", "parent_folder_id": p1_src},
            headers=owner_headers,
        ).status_code
        == 409
    )

    # Self-parenting rejected (400)
    assert (
        workspace_client.patch(
            f"/projects/{project_1}/folders/{p1_src}",
            json={"parent_folder_id": p1_src},
            headers=owner_headers,
        ).status_code
        == 400
    )

    # Moving parent into descendant cycle rejected (400)
    assert (
        workspace_client.patch(
            f"/projects/{project_1}/folders/{p1_src}",
            json={"parent_folder_id": p1_child},
            headers=owner_headers,
        ).status_code
        == 400
    )

    # Invalid folder ID and cross-project folder access rejected (404)
    assert (
        workspace_client.post(
            f"/projects/{project_1}/folders",
            json={"name": "bad", "parent_folder_id": 999999},
            headers=owner_headers,
        ).status_code
        == 404
    )
    assert (
        workspace_client.get(
            f"/projects/{project_2}/folders/{p1_src}",
            headers=owner_headers,
        ).status_code
        == 404
    )
    assert (
        workspace_client.post(
            f"/projects/{project_2}/folders",
            json={"name": "cross", "parent_folder_id": p1_src},
            headers=owner_headers,
        ).status_code
        == 404
    )

    # Invalid folder name rejected (422)
    assert (
        workspace_client.post(
            f"/projects/{project_1}/folders",
            json={"name": "bad/name"},
            headers=owner_headers,
        ).status_code
        == 422
    )

    # Non-existent project ID returns 404
    assert (
        workspace_client.post(
            "/projects/999999/folders",
            json={"name": "src"},
            headers=owner_headers,
        ).status_code
        == 404
    )
    assert (
        workspace_client.get(
            "/projects/999999/folders",
            headers=owner_headers,
        ).status_code
        == 404
    )


def test_folder_rename_move_conflicts_and_descendant_path_updates(
    workspace_client: TestClient,
    owner_headers: dict[str, str],
) -> None:
    project_id = _create_project(workspace_client, owner_headers, name="Move Project")

    src_id = workspace_client.post(
        f"/projects/{project_id}/folders",
        json={"name": "src"},
        headers=owner_headers,
    ).json()["id"]
    lib_id = workspace_client.post(
        f"/projects/{project_id}/folders",
        json={"name": "lib"},
        headers=owner_headers,
    ).json()["id"]
    nested_id = workspace_client.post(
        f"/projects/{project_id}/folders",
        json={"name": "helpers", "parent_folder_id": src_id},
        headers=owner_headers,
    ).json()["id"]
    # Also create a folder named "helpers" under lib_id to test move conflict
    workspace_client.post(
        f"/projects/{project_id}/folders",
        json={"name": "helpers", "parent_folder_id": lib_id},
        headers=owner_headers,
    )

    deep_id = workspace_client.post(
        f"/projects/{project_id}/folders",
        json={"name": "deep", "parent_folder_id": nested_id},
        headers=owner_headers,
    ).json()["id"]
    file_id = workspace_client.post(
        f"/projects/{project_id}/files",
        json={"name": "mod.py", "language": "python", "folder_id": deep_id},
        headers=owner_headers,
    ).json()["id"]
    assert (
        workspace_client.get(f"/projects/{project_id}/files/{file_id}", headers=owner_headers).json()[
            "file_path"
        ]
        == "src/helpers/deep/mod.py"
    )

    # Renaming folder onto existing sibling name returns 409 (not 500)
    rename_conflict = workspace_client.patch(
        f"/projects/{project_id}/folders/{src_id}",
        json={"name": "lib"},
        headers=owner_headers,
    )
    assert rename_conflict.status_code == 409

    # Moving folder into a parent containing a duplicate sibling name returns 409
    move_conflict = workspace_client.patch(
        f"/projects/{project_id}/folders/{nested_id}",
        json={"parent_folder_id": lib_id},
        headers=owner_headers,
    )
    assert move_conflict.status_code == 409

    # Explicit null for non-nullable folder name rejected (422)
    assert (
        workspace_client.patch(
            f"/projects/{project_id}/folders/{nested_id}",
            json={"name": None},
            headers=owner_headers,
        ).status_code
        == 422
    )

    # Move nested folder into another parent ("pkg") and verify descendant paths update
    pkg_id = workspace_client.post(
        f"/projects/{project_id}/folders",
        json={"name": "pkg"},
        headers=owner_headers,
    ).json()["id"]
    move_ok = workspace_client.patch(
        f"/projects/{project_id}/folders/{nested_id}",
        json={"parent_folder_id": pkg_id},
        headers=owner_headers,
    )
    assert move_ok.status_code == 200
    assert move_ok.json()["parent_folder_id"] == pkg_id
    assert (
        workspace_client.get(f"/projects/{project_id}/files/{file_id}", headers=owner_headers).json()[
            "file_path"
        ]
        == "pkg/helpers/deep/mod.py"
    )

    # Move nested folder back to project root (parent_folder_id=None)
    move_root = workspace_client.patch(
        f"/projects/{project_id}/folders/{nested_id}",
        json={"parent_folder_id": None},
        headers=owner_headers,
    )
    assert move_root.status_code == 200
    assert move_root.json()["parent_folder_id"] is None
    assert (
        workspace_client.get(f"/projects/{project_id}/files/{file_id}", headers=owner_headers).json()[
            "file_path"
        ]
        == "helpers/deep/mod.py"
    )


def test_integrity_error_classification() -> None:
    import pytest
    from sqlalchemy.exc import IntegrityError

    from app.services.exceptions import (
        ResourceConflictError,
        ResourceNotFoundError,
        handle_pg_integrity_error,
    )

    unique_orig = Exception({"C": "23505", "n": "uq_folders_project_parent_name"})
    with pytest.raises(ResourceConflictError):
        handle_pg_integrity_error(
            IntegrityError("stmt", {}, unique_orig),
            unique_message="dup",
            fk_message="fk",
        )

    fk_orig = Exception({"C": "23503", "n": "folders_parent_folder_id_fkey"})
    with pytest.raises(ResourceNotFoundError):
        handle_pg_integrity_error(
            IntegrityError("stmt", {}, fk_orig),
            unique_message="dup",
            fk_message="fk",
        )

    other_orig = Exception({"C": "23502"})
    with pytest.raises(IntegrityError):
        handle_pg_integrity_error(
            IntegrityError("stmt", {}, other_orig),
            unique_message="dup",
            fk_message="fk",
        )


def test_folder_rbac_permissions_and_cross_project_isolation(
    workspace_client: TestClient,
    workspace_db: Session,
    workspace_settings: Settings,
    owner_headers: dict[str, str],
) -> None:
    viewer_user, viewer_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="Folder Viewer",
        email="folder-viewer@example.com",
        google_id="google-folder-viewer",
    )
    editor_user, editor_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="Folder Editor",
        email="folder-editor@example.com",
        google_id="google-folder-editor",
    )
    _stranger, stranger_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="Folder Stranger",
        email="folder-stranger@example.com",
        google_id="google-folder-stranger",
    )

    p1 = workspace_client.post(
        "/projects",
        json={"name": "Folder RBAC P1"},
        headers=owner_headers,
    ).json()
    p1_id = p1["id"]
    owner_id = p1["owner_id"]

    p2_id = _create_project(workspace_client, owner_headers, name="Folder RBAC P2")
    p2_folder_id = workspace_client.post(
        f"/projects/{p2_id}/folders",
        json={"name": "other_proj_dir"},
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

    # Owner creates initial folder
    src_id = workspace_client.post(
        f"/projects/{p1_id}/folders",
        json={"name": "src"},
        headers=owner_headers,
    ).json()["id"]

    # Viewer can list and get, but gets 403 on create/update/delete
    assert workspace_client.get(f"/projects/{p1_id}/folders", headers=viewer_headers).status_code == 200
    assert (
        workspace_client.get(f"/projects/{p1_id}/folders/{src_id}", headers=viewer_headers).status_code
        == 200
    )
    assert (
        workspace_client.post(
            f"/projects/{p1_id}/folders",
            json={"name": "blocked"},
            headers=viewer_headers,
        ).status_code
        == 403
    )
    assert (
        workspace_client.patch(
            f"/projects/{p1_id}/folders/{src_id}",
            json={"name": "blocked"},
            headers=viewer_headers,
        ).status_code
        == 403
    )
    assert (
        workspace_client.delete(
            f"/projects/{p1_id}/folders/{src_id}",
            headers=viewer_headers,
        ).status_code
        == 403
    )

    # Non-member gets 403, missing project gets 404
    assert workspace_client.get(f"/projects/{p1_id}/folders", headers=stranger_headers).status_code == 403
    assert workspace_client.get("/projects/999999/folders", headers=owner_headers).status_code == 404

    # Editor can list, get, create, update, and delete
    assert workspace_client.get(f"/projects/{p1_id}/folders", headers=editor_headers).status_code == 200
    assert (
        workspace_client.get(f"/projects/{p1_id}/folders/{src_id}", headers=editor_headers).status_code
        == 200
    )
    child_res = workspace_client.post(
        f"/projects/{p1_id}/folders",
        json={"name": "child", "parent_folder_id": src_id},
        headers=editor_headers,
    )
    assert child_res.status_code == 201
    child_id = child_res.json()["id"]

    upd_res = workspace_client.patch(
        f"/projects/{p1_id}/folders/{child_id}",
        json={"name": "sub"},
        headers=editor_headers,
    )
    assert upd_res.status_code == 200
    assert upd_res.json()["name"] == "sub"

    # Cross-project folder IDs & invalid parent hierarchies remain rejected for Editor
    assert (
        workspace_client.get(
            f"/projects/{p1_id}/folders/{p2_folder_id}",
            headers=editor_headers,
        ).status_code
        == 404
    )
    assert (
        workspace_client.post(
            f"/projects/{p1_id}/folders",
            json={"name": "x", "parent_folder_id": p2_folder_id},
            headers=editor_headers,
        ).status_code
        == 404
    )
    assert (
        workspace_client.patch(
            f"/projects/{p1_id}/folders/{src_id}",
            json={"parent_folder_id": child_id},
            headers=editor_headers,
        ).status_code
        == 400
    )

    assert (
        workspace_client.delete(
            f"/projects/{p1_id}/folders/{child_id}",
            headers=editor_headers,
        ).status_code
        == 204
    )
