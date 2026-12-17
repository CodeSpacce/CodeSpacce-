from fastapi.testclient import TestClient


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
