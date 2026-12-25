"""Tests for Stage A3.3 Developer 4 router mounting on ``app.main.app``."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app


def _route_signatures() -> list[tuple[str, str]]:
    signatures: list[tuple[str, str]] = []
    for path, path_item in app.openapi()["paths"].items():
        for method in sorted(path_item.keys()):
            upper = method.upper()
            if upper in {"GET", "POST", "PUT", "PATCH", "DELETE"}:
                signatures.append((upper, path))
    return signatures


def test_all_expected_routers_registered_without_duplicates() -> None:
    signatures = _route_signatures()
    assert len(signatures) == len(set(signatures)), "Duplicate (method, path) routes detected"
    sig_set = set(signatures)

    # Existing core + compiler endpoints
    for expected in (
        ("GET", "/"),
        ("GET", "/health"),
        ("GET", "/health/db"),
        ("POST", "/auth/login"),
        ("GET", "/auth/me"),
        ("POST", "/projects"),
        ("GET", "/projects/{project_id}/folders"),
        ("GET", "/projects/{project_id}/files"),
        ("POST", "/compiler/execute"),
    ):
        assert expected in sig_set

    # Newly mounted Developer 4 endpoints
    for expected in (
        ("GET", "/projects/{project_id}/files/{file_id}/download"),
        ("GET", "/projects/{project_id}/export"),
        ("GET", "/projects/{project_id}/folders/{folder_id}/export"),
        ("GET", "/github/connect"),
        ("GET", "/github/callback"),
        ("GET", "/github/connection"),
        ("DELETE", "/github/connection"),
        ("GET", "/github/repositories"),
        ("GET", "/github/repositories/{owner}/{repo}/branches"),
        ("POST", "/github/repositories/{owner}/{repo}/branches"),
        ("DELETE", "/github/repositories/{owner}/{repo}/branches/{branch}"),
        ("GET", "/github/repositories/{owner}/{repo}/commits"),
        ("GET", "/github/repositories/{owner}/{repo}/commits/{ref}"),
        ("POST", "/projects/github/import"),
        ("GET", "/projects/{project_id}/github/status"),
        ("POST", "/projects/{project_id}/github/push"),
        ("POST", "/projects/{project_id}/github/pull"),
        ("POST", "/projects/{project_id}/members"),
        ("GET", "/projects/{project_id}/members"),
        ("PATCH", "/projects/{project_id}/members/{user_id}"),
        ("DELETE", "/projects/{project_id}/members/{user_id}"),
        ("POST", "/projects/{project_id}/share-links"),
        ("GET", "/projects/{project_id}/share-links"),
        ("DELETE", "/projects/{project_id}/share-links/{link_id}"),
        ("POST", "/share-links/redeem"),
    ):
        assert expected in sig_set


def test_app_startup_and_mounted_d4_routes_with_postgres(
    workspace_client: TestClient,
    owner_headers: dict[str, str],
    other_user_headers: dict[str, str],
) -> None:
    # Unauthenticated requests hit real auth dependency
    assert workspace_client.get("/github/connection").status_code == 401
    assert workspace_client.get("/projects/1/export").status_code == 401
    assert workspace_client.post("/share-links/redeem", json={"token": "x"}).status_code == 401

    # Health check confirms app lifespan startup
    assert workspace_client.get("/health").status_code == 200

    # GitHub connection status via PostgreSQL WorkspaceStore
    gh_res = workspace_client.get("/github/connection", headers=owner_headers)
    assert gh_res.status_code == 200
    assert gh_res.json()["connected"] is False

    # Create project + file via Dev 2 routes, then export via mounted D4 exports router
    proj_res = workspace_client.post(
        "/projects",
        json={"name": "Mounted Export", "description": None},
        headers=owner_headers,
    )
    assert proj_res.status_code == 201
    project_id = proj_res.json()["id"]

    file_res = workspace_client.post(
        f"/projects/{project_id}/files",
        json={"name": "main.py", "language": "python", "content": "print('ok')\n"},
        headers=owner_headers,
    )
    assert file_res.status_code == 201

    export_res = workspace_client.get(
        f"/projects/{project_id}/export",
        headers=owner_headers,
    )
    assert export_res.status_code == 200
    assert export_res.headers["content-type"] == "application/zip"

    # Sharing router via PostgreSQL WorkspaceStore
    share_res = workspace_client.post(
        f"/projects/{project_id}/share-links",
        json={"permission": "viewer", "expires_in_hours": 24, "single_use": True},
        headers=owner_headers,
    )
    assert share_res.status_code == 201
    raw_token = share_res.json()["share_token"]

    redeem_res = workspace_client.post(
        "/share-links/redeem",
        json={"token": raw_token},
        headers=other_user_headers,
    )
    assert redeem_res.status_code == 200
    assert redeem_res.json() == {
        "project_id": project_id,
        "role": "viewer",
        "joined": True,
    }
