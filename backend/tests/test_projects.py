from fastapi.testclient import TestClient
import pytest
from sqlalchemy.orm import Session

from app.database import Settings
from app.integrations.backend_contracts import ProjectRole
from app.models.project_member import ProjectMember
from app.services import project_service
from app.services.exceptions import PermissionDeniedError, ResourceNotFoundError
from tests.conftest import issue_auth_headers


def test_projects_require_authentication(workspace_client: TestClient) -> None:
    assert workspace_client.post("/projects", json={"name": "Unauth"}).status_code == 401
    assert workspace_client.get("/projects").status_code == 401
    assert workspace_client.get("/projects/1").status_code == 401
    assert workspace_client.patch("/projects/1", json={"name": "X"}).status_code == 401
    assert workspace_client.delete("/projects/1").status_code == 401


def test_create_list_get_update_delete_project(
    workspace_client: TestClient,
    owner_headers: dict[str, str],
) -> None:
    create_res = workspace_client.post(
        "/projects",
        json={"name": "  CodeSpacce IDE  ", "description": "Collaborative workspace"},
        headers=owner_headers,
    )
    assert create_res.status_code == 201
    project = create_res.json()
    project_id = project["id"]
    assert project["name"] == "CodeSpacce IDE"
    assert project["description"] == "Collaborative workspace"

    list_res = workspace_client.get("/projects", headers=owner_headers)
    assert list_res.status_code == 200
    assert [p["id"] for p in list_res.json()] == [project_id]

    get_res = workspace_client.get(f"/projects/{project_id}", headers=owner_headers)
    assert get_res.status_code == 200
    assert get_res.json()["name"] == "CodeSpacce IDE"

    # Update name only preserves description
    patch_name_res = workspace_client.patch(
        f"/projects/{project_id}",
        json={"name": "Renamed Project"},
        headers=owner_headers,
    )
    assert patch_name_res.status_code == 200
    assert patch_name_res.json()["name"] == "Renamed Project"
    assert patch_name_res.json()["description"] == "Collaborative workspace"

    # Explicit null clears description
    patch_clear_res = workspace_client.patch(
        f"/projects/{project_id}",
        json={"description": None},
        headers=owner_headers,
    )
    assert patch_clear_res.status_code == 200
    assert patch_clear_res.json()["description"] is None

    # Explicit null for non-nullable name rejected (422)
    assert (
        workspace_client.patch(
            f"/projects/{project_id}",
            json={"name": None},
            headers=owner_headers,
        ).status_code
        == 422
    )

    # Create nested folder and file to verify cascade delete on project deletion
    folder_res = workspace_client.post(
        f"/projects/{project_id}/folders",
        json={"name": "src"},
        headers=owner_headers,
    )
    assert folder_res.status_code == 201
    folder_id = folder_res.json()["id"]
    file_res = workspace_client.post(
        f"/projects/{project_id}/files",
        json={"name": "main.py", "language": "python", "folder_id": folder_id},
        headers=owner_headers,
    )
    assert file_res.status_code == 201

    # Delete project cascades to folders and files
    del_res = workspace_client.delete(f"/projects/{project_id}", headers=owner_headers)
    assert del_res.status_code == 204
    assert workspace_client.get(f"/projects/{project_id}", headers=owner_headers).status_code == 404
    assert workspace_client.get(f"/projects/{project_id}/folders", headers=owner_headers).status_code == 404
    assert workspace_client.get(f"/projects/{project_id}/files", headers=owner_headers).status_code == 404


def test_project_validation_missing_id_and_cross_user_isolation(
    workspace_client: TestClient,
    owner_headers: dict[str, str],
    other_user_headers: dict[str, str],
) -> None:
    # Blank project name rejected
    assert (
        workspace_client.post(
            "/projects",
            json={"name": "   "},
            headers=owner_headers,
        ).status_code
        == 422
    )

    # Non-existent project returns 404
    assert workspace_client.get("/projects/999999", headers=owner_headers).status_code == 404

    created = workspace_client.post(
        "/projects",
        json={"name": "Private Project"},
        headers=owner_headers,
    ).json()
    project_id = created["id"]

    # Other user's list does not contain owner's project
    other_list = workspace_client.get("/projects", headers=other_user_headers)
    assert other_list.status_code == 200
    assert other_list.json() == []

    # Other user cannot read, update, or delete owner's project
    assert workspace_client.get(f"/projects/{project_id}", headers=other_user_headers).status_code == 403
    assert (
        workspace_client.patch(
            f"/projects/{project_id}",
            json={"name": "Hijacked"},
            headers=other_user_headers,
        ).status_code
        == 403
    )
    assert workspace_client.delete(f"/projects/{project_id}", headers=other_user_headers).status_code == 403


def test_project_role_authorization_and_shared_project_listing(
    workspace_client: TestClient,
    workspace_db: Session,
    workspace_settings: Settings,
    owner_headers: dict[str, str],
) -> None:
    viewer_user, viewer_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="Viewer User",
        email="proj-viewer@example.com",
        google_id="google-proj-viewer",
    )
    editor_user, editor_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="Editor User",
        email="proj-editor@example.com",
        google_id="google-proj-editor",
    )
    stranger_user, stranger_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="Stranger User",
        email="proj-stranger@example.com",
        google_id="google-proj-stranger",
    )

    shared_proj = workspace_client.post(
        "/projects",
        json={"name": "Shared Project", "description": "Collab"},
        headers=owner_headers,
    ).json()
    shared_id = shared_proj["id"]
    owner_id = shared_proj["owner_id"]

    unrelated_proj = workspace_client.post(
        "/projects",
        json={"name": "Private Owner Project"},
        headers=owner_headers,
    ).json()
    unrelated_id = unrelated_proj["id"]

    viewer_own_proj = workspace_client.post(
        "/projects",
        json={"name": "Viewer Own Project"},
        headers=viewer_headers,
    ).json()

    workspace_db.add_all(
        [
            ProjectMember(
                project_id=shared_id,
                user_id=viewer_user.id,
                role=ProjectRole.VIEWER.value,
                invited_by=owner_id,
            ),
            ProjectMember(
                project_id=shared_id,
                user_id=editor_user.id,
                role=ProjectRole.EDITOR.value,
                invited_by=owner_id,
            ),
        ]
    )
    workspace_db.flush()

    # Service-level role checks
    assert (
        project_service.get_project_for_role(
            workspace_db,
            project_id=shared_id,
            user_id=owner_id,
            min_role=ProjectRole.OWNER,
            for_update=True,
        ).id
        == shared_id
    )
    assert (
        project_service.get_project_for_role(
            workspace_db,
            project_id=shared_id,
            user_id=editor_user.id,
            min_role=ProjectRole.VIEWER,
        ).id
        == shared_id
    )
    assert (
        project_service.get_project_for_role(
            workspace_db,
            project_id=shared_id,
            user_id=editor_user.id,
            min_role=ProjectRole.EDITOR,
        ).id
        == shared_id
    )
    assert (
        project_service.get_project_for_role(
            workspace_db,
            project_id=shared_id,
            user_id=viewer_user.id,
            min_role=ProjectRole.VIEWER,
        ).id
        == shared_id
    )
    with pytest.raises(PermissionDeniedError):
        project_service.get_project_for_role(
            workspace_db,
            project_id=shared_id,
            user_id=viewer_user.id,
            min_role=ProjectRole.EDITOR,
        )
    with pytest.raises(PermissionDeniedError):
        project_service.get_project_for_role(
            workspace_db,
            project_id=shared_id,
            user_id=stranger_user.id,
            min_role=ProjectRole.VIEWER,
        )
    with pytest.raises(ResourceNotFoundError):
        project_service.get_project_for_role(
            workspace_db,
            project_id=999_999,
            user_id=owner_id,
            min_role=ProjectRole.VIEWER,
        )

    # HTTP GET /projects includes shared projects without duplicates or unrelated projects
    viewer_list_ids = [p["id"] for p in workspace_client.get("/projects", headers=viewer_headers).json()]
    assert len(viewer_list_ids) == len(set(viewer_list_ids))
    assert set(viewer_list_ids) == {shared_id, viewer_own_proj["id"]}
    assert unrelated_id not in viewer_list_ids

    editor_list_ids = [p["id"] for p in workspace_client.get("/projects", headers=editor_headers).json()]
    assert editor_list_ids == [shared_id]

    assert workspace_client.get("/projects", headers=stranger_headers).json() == []

    # HTTP GET /projects/{id} allows viewer+ and denies stranger
    assert workspace_client.get(f"/projects/{shared_id}", headers=viewer_headers).status_code == 200
    assert workspace_client.get(f"/projects/{shared_id}", headers=editor_headers).status_code == 200
    assert workspace_client.get(f"/projects/{shared_id}", headers=stranger_headers).status_code == 403

    # PATCH and DELETE remain owner-only
    for member_headers in (viewer_headers, editor_headers, stranger_headers):
        assert (
            workspace_client.patch(
                f"/projects/{shared_id}",
                json={"name": "Nope"},
                headers=member_headers,
            ).status_code
            == 403
        )
        assert workspace_client.delete(f"/projects/{shared_id}", headers=member_headers).status_code == 403
