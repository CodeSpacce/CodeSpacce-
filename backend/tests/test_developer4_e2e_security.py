"""End-to-end cross-feature Developer 4 journey and security tests."""

from __future__ import annotations

import base64
import io
import zipfile

from fastapi.testclient import TestClient
import httpx

from app.routes.exports import router as exports_router
from app.routes.github import get_github_client, router as github_router
from app.routes.sharing import router as sharing_router
from app.schemas.concurrency import OptimisticFileUpdateRequest
from app.services.concurrency_service import update_file_with_concurrency
from app.services.github_client import GitHubClient
from tests.d4_fixtures import InMemoryWorkspaceStore, build_d4_test_app, make_test_settings


def test_end_to_end_import_collaborate_export_push_and_revoke() -> None:
    remote = {
        "head": "sha-init",
        "pushed_tree": None,
        "pushed_commit": None,
    }

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/login/oauth/access_token":
            return httpx.Response(200, json={"access_token": "gho_e2e", "scope": "repo"})
        if path == "/user":
            return httpx.Response(200, json={"id": 7, "login": "owner-gh"})
        if path == "/repos/owner-gh/starter":
            return httpx.Response(
                200,
                json={
                    "id": 700,
                    "name": "starter",
                    "full_name": "owner-gh/starter",
                    "owner": {"login": "owner-gh"},
                    "private": True,
                    "default_branch": "main",
                    "html_url": "https://github.com/owner-gh/starter",
                },
            )
        if path == "/repos/owner-gh/starter/branches/main":
            return httpx.Response(200, json={"commit": {"sha": remote["head"]}})
        if path == "/repos/owner-gh/starter/git/trees/sha-init":
            return httpx.Response(
                200,
                json={
                    "truncated": False,
                    "tree": [
                        {"path": "src", "mode": "040000", "type": "tree", "sha": "t0", "size": 0},
                        {"path": "src/main.py", "mode": "100644", "type": "blob", "sha": "b0", "size": 12},
                    ],
                },
            )
        if path == "/repos/owner-gh/starter/git/blobs/b0":
            return httpx.Response(
                200,
                json={"encoding": "base64", "content": base64.b64encode(b"print('v1')\n").decode()},
            )
        if path == "/repos/owner-gh/starter/git/blobs" and request.method == "POST":
            return httpx.Response(201, json={"sha": "b_new"})
        if path == "/repos/owner-gh/starter/git/trees" and request.method == "POST":
            remote["pushed_tree"] = request.content.decode()
            return httpx.Response(201, json={"sha": "tree_new"})
        if path == "/repos/owner-gh/starter/git/commits" and request.method == "POST":
            return httpx.Response(201, json={"sha": "sha-final"})
        if path == "/repos/owner-gh/starter/git/refs/heads/main" and request.method == "PATCH":
            remote["head"] = "sha-final"
            return httpx.Response(200, json={"object": {"sha": "sha-final"}})
        return httpx.Response(404)

    store = InMemoryWorkspaceStore(rbac_active=True)
    owner = store.seed_user(name="Owner", email="owner@example.com")
    editor = store.seed_user(name="Editor", email="editor@example.com")
    viewer = store.seed_user(name="Viewer", email="viewer@example.com")
    user_box = {"user": owner}
    settings = make_test_settings()

    app = build_d4_test_app(
        store, user_box, settings, exports_router, github_router, sharing_router
    )
    app.dependency_overrides[get_github_client] = lambda: GitHubClient(
        settings, transport=httpx.MockTransport(handler)
    )
    client = TestClient(app)

    # 1. Owner links GitHub & imports repo
    conn = client.get("/github/connect").json()["authorization_url"]
    state = conn.split("state=")[1].split("&")[0]
    assert client.get(f"/github/callback?code=c1&state={state}", follow_redirects=False).status_code == 302
    imp = client.post("/projects/github/import", json={"owner": "owner-gh", "repo": "starter"})
    assert imp.status_code == 201
    pid = imp.json()["project_id"]

    # 2. Owner invites editor directly and creates viewer share link
    assert (
        client.post(f"/projects/{pid}/members", json={"email": "editor@example.com", "role": "editor"}).status_code
        == 201
    )
    share_token = client.post(
        f"/projects/{pid}/share-links", json={"permission": "viewer", "single_use": True}
    ).json()["share_token"]

    user_box["user"] = viewer
    assert client.post("/share-links/redeem", json={"token": share_token}).status_code == 200

    # 3. Editor updates file with optimistic concurrency
    main_file = store.get_file_by_path(pid, "src/main.py")
    updated = update_file_with_concurrency(
        store,
        project_id=pid,
        file_id=main_file.id,
        user_id=editor.id,
        payload=OptimisticFileUpdateRequest(content="print('v2')\n", expected_version=1),
        settings=settings,
    )
    assert updated.version == 2

    # 4. Viewer exports ZIP and sees updated content, but cannot push to GitHub
    zip_res = client.get(f"/projects/{pid}/export")
    assert zip_res.status_code == 200
    with zipfile.ZipFile(io.BytesIO(zip_res.content), "r") as zf:
        assert zf.read("starter/src/main.py") == b"print('v2')\n"
    assert client.post(f"/projects/{pid}/github/push", json={"commit_message": "nope"}).status_code == 403

    # 5. Owner pushes editor's update to GitHub
    user_box["user"] = owner
    push_res = client.post(f"/projects/{pid}/github/push", json={"commit_message": "ship v2"})
    assert push_res.status_code == 200
    assert push_res.json()["commit_sha"] == "sha-final"

    # 6. Owner revokes viewer -> viewer loses download/export access
    assert client.delete(f"/projects/{pid}/members/{viewer.id}").status_code == 204
    user_box["user"] = viewer
    assert client.get(f"/projects/{pid}/export").status_code == 403
