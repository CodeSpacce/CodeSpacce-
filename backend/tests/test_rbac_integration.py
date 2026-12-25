"""End-to-end PostgreSQL RBAC integration tests across all mounted routers (Stage A3.4 Step 5)."""

from __future__ import annotations

from fastapi.testclient import TestClient
import pytest
from sqlalchemy.orm import Session

from app.database import Settings
from app.integrations.backend_contracts import ProjectRole
from app.integrations.sqlalchemy_workspace_store import SQLAlchemyWorkspaceStore
from app.services import github_import_service
from app.services.d4_exceptions import PermissionDeniedError
from app.services.github_client import GitHubClient
from tests.conftest import issue_auth_headers


def test_full_rbac_lifecycle_promotion_demotion_removal_and_exports(
    workspace_client: TestClient,
    workspace_db: Session,
    workspace_settings: Settings,
    owner_headers: dict[str, str],
) -> None:
    viewer_user, viewer_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="RBAC Viewer",
        email="rbac-viewer@example.com",
        google_id="google-rbac-viewer",
    )
    editor_user, editor_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="RBAC Editor",
        email="rbac-editor@example.com",
        google_id="google-rbac-editor",
    )
    _stranger, stranger_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="RBAC Stranger",
        email="rbac-stranger@example.com",
        google_id="google-rbac-stranger",
    )

    # Owner creates project 1 (shared) and project 2 (unshared)
    p1_id = workspace_client.post(
        "/projects",
        json={"name": "RBAC E2E Project"},
        headers=owner_headers,
    ).json()["id"]
    p1_folder = workspace_client.post(
        f"/projects/{p1_id}/folders",
        json={"name": "src"},
        headers=owner_headers,
    ).json()["id"]
    p1_file = workspace_client.post(
        f"/projects/{p1_id}/files",
        json={
            "name": "main.py",
            "language": "python",
            "folder_id": p1_folder,
            "content": "print('v1')\n",
        },
        headers=owner_headers,
    ).json()["id"]

    p2_id = workspace_client.post(
        "/projects",
        json={"name": "Unshared P2"},
        headers=owner_headers,
    ).json()["id"]
    p2_folder = workspace_client.post(
        f"/projects/{p2_id}/folders",
        json={"name": "private_dir"},
        headers=owner_headers,
    ).json()["id"]
    p2_file = workspace_client.post(
        f"/projects/{p2_id}/files",
        json={
            "name": "secret.py",
            "language": "python",
            "folder_id": p2_folder,
            "content": "SECRET = 1\n",
        },
        headers=owner_headers,
    ).json()["id"]

    # Owner invites viewer via /members, and editor joins via single-use share link
    inv_res = workspace_client.post(
        f"/projects/{p1_id}/members",
        json={"email": viewer_user.email, "role": "viewer"},
        headers=owner_headers,
    )
    assert inv_res.status_code == 201

    link_res = workspace_client.post(
        f"/projects/{p1_id}/share-links",
        json={"permission": "editor", "expires_in_hours": 24, "single_use": True},
        headers=owner_headers,
    )
    assert link_res.status_code == 201
    redeem_res = workspace_client.post(
        "/share-links/redeem",
        json={"token": link_res.json()["share_token"]},
        headers=editor_headers,
    )
    assert redeem_res.status_code == 200
    assert redeem_res.json() == {"project_id": p1_id, "role": "editor", "joined": True}

    # Viewer & Editor can export project, folder, and single file; Stranger gets 403
    for hdrs in (viewer_headers, editor_headers):
        assert workspace_client.get(f"/projects/{p1_id}/export", headers=hdrs).status_code == 200
        assert (
            workspace_client.get(
                f"/projects/{p1_id}/folders/{p1_folder}/export",
                headers=hdrs,
            ).status_code
            == 200
        )
        assert (
            workspace_client.get(
                f"/projects/{p1_id}/files/{p1_file}/download",
                headers=hdrs,
            ).status_code
            == 200
        )
        assert workspace_client.get(f"/projects/{p1_id}/members", headers=hdrs).status_code == 200

    assert workspace_client.get(f"/projects/{p1_id}/export", headers=stranger_headers).status_code == 403
    assert workspace_client.get(f"/projects/{p1_id}/members", headers=stranger_headers).status_code == 403

    # Cross-project export/download isolation
    assert (
        workspace_client.get(
            f"/projects/{p1_id}/files/{p2_file}/download",
            headers=editor_headers,
        ).status_code
        == 404
    )
    assert (
        workspace_client.get(
            f"/projects/{p1_id}/folders/{p2_folder}/export",
            headers=editor_headers,
        ).status_code
        == 404
    )

    # Editor cannot manage members, share links, or project metadata
    assert (
        workspace_client.post(
            f"/projects/{p1_id}/members",
            json={"email": "rbac-stranger@example.com", "role": "viewer"},
            headers=editor_headers,
        ).status_code
        == 403
    )
    assert workspace_client.get(f"/projects/{p1_id}/share-links", headers=editor_headers).status_code == 403
    assert (
        workspace_client.patch(
            f"/projects/{p1_id}",
            json={"name": "Nope"},
            headers=editor_headers,
        ).status_code
        == 403
    )

    # Promote Viewer -> Editor: write access immediately takes effect
    assert (
        workspace_client.post(
            f"/projects/{p1_id}/files",
            json={"name": "promoted.py", "language": "python"},
            headers=viewer_headers,
        ).status_code
        == 403
    )
    promote_res = workspace_client.patch(
        f"/projects/{p1_id}/members/{viewer_user.id}",
        json={"role": "editor"},
        headers=owner_headers,
    )
    assert promote_res.status_code == 200
    assert (
        workspace_client.post(
            f"/projects/{p1_id}/files",
            json={"name": "promoted.py", "language": "python"},
            headers=viewer_headers,
        ).status_code
        == 201
    )

    # Demote Editor -> Viewer: write access immediately revoked
    demote_res = workspace_client.patch(
        f"/projects/{p1_id}/members/{editor_user.id}",
        json={"role": "viewer"},
        headers=owner_headers,
    )
    assert demote_res.status_code == 200
    assert (
        workspace_client.post(
            f"/projects/{p1_id}/folders",
            json={"name": "demoted_dir"},
            headers=editor_headers,
        ).status_code
        == 403
    )

    # Remove member: all access immediately revoked
    del_mem = workspace_client.delete(
        f"/projects/{p1_id}/members/{editor_user.id}",
        headers=owner_headers,
    )
    assert del_mem.status_code == 204
    assert workspace_client.get(f"/projects/{p1_id}", headers=editor_headers).status_code == 403
    assert workspace_client.get(f"/projects/{p1_id}/files", headers=editor_headers).status_code == 403
    assert workspace_client.get(f"/projects/{p1_id}/export", headers=editor_headers).status_code == 403


def test_github_project_routes_enforce_owner_only_and_cross_project_isolation(
    workspace_client: TestClient,
    workspace_db: Session,
    workspace_settings: Settings,
    owner_headers: dict[str, str],
) -> None:
    viewer_user, viewer_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="GH Viewer",
        email="gh-viewer@example.com",
        google_id="google-gh-viewer",
    )
    editor_user, editor_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="GH Editor",
        email="gh-editor@example.com",
        google_id="google-gh-editor",
    )
    stranger_user, stranger_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="GH Stranger",
        email="gh-stranger@example.com",
        google_id="google-gh-stranger",
    )

    p1_id = workspace_client.post(
        "/projects",
        json={"name": "GH Owner Project"},
        headers=owner_headers,
    ).json()["id"]

    workspace_client.post(
        f"/projects/{p1_id}/members",
        json={"email": viewer_user.email, "role": "viewer"},
        headers=owner_headers,
    )
    workspace_client.post(
        f"/projects/{p1_id}/members",
        json={"email": editor_user.email, "role": "editor"},
        headers=owner_headers,
    )

    # Personal GitHub connection endpoint works per authenticated user
    assert workspace_client.get("/github/connection", headers=editor_headers).status_code == 200
    assert workspace_client.get("/github/connection").status_code == 401

    # Project-scoped GitHub status/push/pull reject Editor, Viewer, and Stranger with 403
    for hdrs in (editor_headers, viewer_headers, stranger_headers):
        assert workspace_client.get(f"/projects/{p1_id}/github/status", headers=hdrs).status_code == 403
        assert (
            workspace_client.post(
                f"/projects/{p1_id}/github/push",
                json={"commit_message": "unauthorized"},
                headers=hdrs,
            ).status_code
            == 403
        )
        assert workspace_client.post(f"/projects/{p1_id}/github/pull", headers=hdrs).status_code == 403

    # Owner passes RBAC and reaches GitHub connection check (401 because owner has no GitHubConnection)
    owner_status = workspace_client.get(f"/projects/{p1_id}/github/status", headers=owner_headers)
    assert owner_status.status_code == 401
    assert "GitHub account is not connected" in owner_status.json()["detail"]

    # Existing-project GitHub import rejects Editor and Stranger even when they have GitHub connected
    from app.services.token_crypto import TokenCrypto

    enc_key = TokenCrypto.generate_key()
    crypto = TokenCrypto(enc_key)
    gh_settings = workspace_settings.model_copy(update={"github_token_encryption_key": enc_key})
    store = SQLAlchemyWorkspaceStore(workspace_db)
    for idx, uid in enumerate((editor_user.id, stranger_user.id), start=1):
        store.upsert_github_connection(
            user_id=uid,
            github_user_id=900_000 + idx,
            github_login=f"gh-user-{idx}",
            access_token_encrypted=crypto.encrypt(f"gho_test_{idx}"),
            scopes=["repo"],
        )
    client = GitHubClient(gh_settings)
    for uid in (editor_user.id, stranger_user.id):
        with pytest.raises(PermissionDeniedError):
            github_import_service.import_github_repository(
                store,
                client,
                gh_settings,
                user_id=uid,
                owner="octo",
                repo="demo",
                target_project_id=p1_id,
            )
