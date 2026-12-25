"""RBAC matrix, member invitations, and hashed ShareLink security tests."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from app.integrations.backend_contracts import ProjectRole
from app.routes.exports import router as exports_router
from app.routes.sharing import router as sharing_router
from app.services.authorization_service import (
    can_edit_project,
    can_manage_members,
    can_read_project,
)
from tests.d4_fixtures import InMemoryWorkspaceStore, build_d4_test_app, make_test_settings


def test_rbac_disabled_gate_blocks_sharing_and_non_owners() -> None:
    store = InMemoryWorkspaceStore(rbac_active=False)
    owner = store.seed_user(name="Owner", email="owner@example.com")
    viewer = store.seed_user(name="Viewer", email="viewer@example.com")
    project = store.create_project(name="Proj", description=None, owner_id=owner.id)
    file_obj = store.create_file(
        project_id=project.id,
        folder_id=None,
        name="main.py",
        file_path="main.py",
        language="python",
        content="print(1)",
    )
    user_box = {"user": owner}
    client = TestClient(
        build_d4_test_app(store, user_box, make_test_settings(), sharing_router, exports_router)
    )

    # Sharing endpoints disabled until Dev 2 migration approval
    assert (
        client.post(
            f"/projects/{project.id}/members",
            json={"email": "viewer@example.com", "role": "viewer"},
        ).status_code
        == 403
    )

    # Even if a row existed, RBAC gate keeps project owner-only
    store.upsert_member(project_id=project.id, user_id=viewer.id, role=ProjectRole.VIEWER, invited_by=owner.id)
    assert can_read_project(store, project_id=project.id, user_id=viewer.id) is False
    user_box["user"] = viewer
    assert client.get(f"/projects/{project.id}/files/{file_obj.id}/download").status_code == 403


def test_sharing_lifecycle_and_role_matrix() -> None:
    store = InMemoryWorkspaceStore(rbac_active=True)
    owner = store.seed_user(name="Owner", email="owner@example.com")
    editor = store.seed_user(name="Editor", email="editor@example.com")
    viewer = store.seed_user(name="Viewer", email="viewer@example.com")
    stranger = store.seed_user(name="Stranger", email="stranger@example.com")

    project = store.create_project(name="Collab", description=None, owner_id=owner.id)
    file_obj = store.create_file(
        project_id=project.id,
        folder_id=None,
        name="app.py",
        file_path="app.py",
        language="python",
        content="print('collab')",
    )
    user_box = {"user": owner}
    client = TestClient(
        build_d4_test_app(store, user_box, make_test_settings(), sharing_router, exports_router)
    )

    # Owner invites editor and viewer
    inv_e = client.post(
        f"/projects/{project.id}/members",
        json={"email": "editor@example.com", "role": "editor"},
    )
    assert inv_e.status_code == 201
    inv_v = client.post(
        f"/projects/{project.id}/members",
        json={"email": "viewer@example.com", "role": "viewer"},
    )
    assert inv_v.status_code == 201

    # Cannot escalate to owner or invite nonexistent user
    assert (
        client.post(
            f"/projects/{project.id}/members",
            json={"email": "viewer@example.com", "role": "owner"},
        ).status_code
        == 422
    )
    assert (
        client.post(
            f"/projects/{project.id}/members",
            json={"email": "missing@example.com", "role": "viewer"},
        ).status_code
        == 404
    )

    # Authorization matrix checks
    assert can_manage_members(store, project_id=project.id, user_id=owner.id) is True
    assert can_edit_project(store, project_id=project.id, user_id=editor.id) is True
    assert can_manage_members(store, project_id=project.id, user_id=editor.id) is False
    assert can_read_project(store, project_id=project.id, user_id=viewer.id) is True
    assert can_edit_project(store, project_id=project.id, user_id=viewer.id) is False
    assert can_read_project(store, project_id=project.id, user_id=stranger.id) is False

    # Viewer and editor can download; stranger gets 403
    user_box["user"] = viewer
    assert client.get(f"/projects/{project.id}/files/{file_obj.id}/download").status_code == 200
    assert (
        client.post(
            f"/projects/{project.id}/members",
            json={"email": "stranger@example.com", "role": "viewer"},
        ).status_code
        == 403
    )

    user_box["user"] = editor
    assert client.get(f"/projects/{project.id}/export").status_code == 200
    assert (
        client.patch(
            f"/projects/{project.id}/members/{viewer.id}",
            json={"role": "editor"},
        ).status_code
        == 403
    )

    user_box["user"] = stranger
    assert client.get(f"/projects/{project.id}/export").status_code == 403

    # Owner updates viewer -> editor and removes member
    user_box["user"] = owner
    upd = client.patch(f"/projects/{project.id}/members/{viewer.id}", json={"role": "editor"})
    assert upd.status_code == 200
    assert upd.json()["role"] == "editor"
    assert client.delete(f"/projects/{project.id}/members/{viewer.id}").status_code == 204


def test_share_link_hashing_expiry_revocation_and_single_use() -> None:
    store = InMemoryWorkspaceStore(rbac_active=True)
    owner = store.seed_user(name="Owner", email="owner@example.com")
    guest = store.seed_user(name="Guest", email="guest@example.com")
    guest2 = store.seed_user(name="Guest2", email="guest2@example.com")
    project = store.create_project(name="Shared", description=None, owner_id=owner.id)

    user_box = {"user": owner}
    client = TestClient(build_d4_test_app(store, user_box, make_test_settings(), sharing_router))

    # Create single-use link
    create_res = client.post(
        f"/projects/{project.id}/share-links",
        json={"permission": "viewer", "expires_in_hours": 24, "single_use": True},
    )
    assert create_res.status_code == 201
    created = create_res.json()
    raw_token = created["share_token"]
    link_id = created["id"]

    # Stored hash differs from raw token, and listing links never reveals raw token
    stored_link = store.get_share_link_by_id(project.id, link_id)
    assert stored_link.token_hash != raw_token
    listed = client.get(f"/projects/{project.id}/share-links").json()
    assert "share_token" not in listed[0]

    # Guest redeems once -> joins as viewer
    user_box["user"] = guest
    redeem1 = client.post("/share-links/redeem", json={"token": raw_token})
    assert redeem1.status_code == 200
    assert redeem1.json() == {"project_id": project.id, "role": "viewer", "joined": True}

    # Single-use link rejects second redemption
    user_box["user"] = guest2
    assert client.post("/share-links/redeem", json={"token": raw_token}).status_code == 403

    # Reusable link revoked -> 403
    user_box["user"] = owner
    link2 = client.post(
        f"/projects/{project.id}/share-links",
        json={"permission": "editor", "expires_in_hours": 24, "single_use": False},
    ).json()
    assert client.delete(f"/projects/{project.id}/share-links/{link2['id']}").status_code == 200
    user_box["user"] = guest2
    assert client.post("/share-links/redeem", json={"token": link2["share_token"]}).status_code == 403

    # Expired link -> 403
    user_box["user"] = owner
    link3 = client.post(
        f"/projects/{project.id}/share-links",
        json={"permission": "viewer", "expires_in_hours": 1},
    ).json()
    store.get_share_link_by_id(project.id, link3["id"]).expires_at = datetime.now(UTC) - timedelta(
        minutes=5
    )
    user_box["user"] = guest2
    assert client.post("/share-links/redeem", json={"token": link3["share_token"]}).status_code == 403

    # Reusable link allows multiple guests without setting redeemed_at
    user_box["user"] = owner
    link4 = client.post(
        f"/projects/{project.id}/share-links",
        json={"permission": "viewer", "expires_in_hours": 24, "single_use": False},
    ).json()
    user_box["user"] = guest
    assert client.post("/share-links/redeem", json={"token": link4["share_token"]}).status_code == 200
    user_box["user"] = guest2
    assert client.post("/share-links/redeem", json={"token": link4["share_token"]}).status_code == 200
    assert store.get_share_link_by_id(project.id, link4["id"]).redeemed_at is None
