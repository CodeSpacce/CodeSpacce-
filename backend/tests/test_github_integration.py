"""Mocked integration tests for GitHub OAuth, discovery, import, push, and pull."""

from __future__ import annotations

import base64
import json
from typing import Any

from fastapi.testclient import TestClient
import httpx
import pytest

from app.integrations.backend_contracts import ProjectRole
from app.routes.github import get_github_client, router as github_router
from app.services.github_client import GitHubClient
from tests.d4_fixtures import InMemoryWorkspaceStore, build_d4_test_app, make_test_settings


def _make_mock_app(handler):
    store = InMemoryWorkspaceStore(rbac_active=True)
    owner = store.seed_user(name="Owner", email="owner@example.com")
    other = store.seed_user(name="Other", email="other@example.com")
    user_box = {"user": owner}
    settings = make_test_settings()
    transport = httpx.MockTransport(handler)
    app = build_d4_test_app(store, user_box, settings, github_router)
    app.dependency_overrides[get_github_client] = lambda: GitHubClient(
        settings,
        transport=transport,
    )
    client = TestClient(app)
    return store, owner, other, user_box, settings, client


def _connect_owner_github(client: TestClient) -> None:
    res = client.get("/github/connect")
    assert res.status_code == 200
    auth_url = res.json()["authorization_url"]
    assert "state=" in auth_url
    state = auth_url.split("state=")[1].split("&")[0]
    cb = client.get(f"/github/callback?code=oauth-code-1&state={state}", follow_redirects=False)
    assert cb.status_code == 302


def test_github_oauth_connect_csrf_isolation_and_disconnect() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/login/oauth/access_token":
            return httpx.Response(
                200,
                json={"access_token": "gho_secret_123", "token_type": "bearer", "scope": "read:user repo"},
            )
        if request.url.path == "/user":
            assert request.headers["Authorization"] == "Bearer gho_secret_123"
            return httpx.Response(200, json={"id": 42, "login": "octo-dev4"})
        return httpx.Response(404)

    store, owner, other, user_box, _settings, client = _make_mock_app(handler)

    # Open redirect rejected
    assert client.get("/github/connect?redirect_to=https://evil.example/steal").status_code == 400

    # Initiate connect
    conn_res = client.get("/github/connect")
    assert conn_res.status_code == 200
    state = conn_res.json()["authorization_url"].split("state=")[1].split("&")[0]

    # Tampered state rejected
    assert client.get("/github/callback?code=abc&state=wrong-state", follow_redirects=False).status_code == 400

    # Cross-user state hijack blocked (403)
    user_box["user"] = other
    assert (
        client.get(f"/github/callback?code=abc&state={state}", follow_redirects=False).status_code
        == 403
    )

    # Valid owner callback
    user_box["user"] = owner
    cb = client.get(f"/github/callback?code=valid-code&state={state}", follow_redirects=False)
    assert cb.status_code == 302

    # Status never leaks access token
    status_res = client.get("/github/connection")
    assert status_res.status_code == 200
    body = status_res.json()
    assert body["connected"] is True
    assert body["github_login"] == "octo-dev4"
    assert "gho_secret_123" not in json.dumps(body)
    assert store.get_github_connection(owner.id).access_token_encrypted != "gho_secret_123"

    # Disconnect
    del_res = client.delete("/github/connection")
    assert del_res.status_code == 200
    assert del_res.json()["disconnected"] is True
    assert client.get("/github/connection").json()["connected"] is False


def test_github_discovery_pagination_rate_limit_and_retries() -> None:
    calls = {"repos": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/login/oauth/access_token":
            return httpx.Response(200, json={"access_token": "gho_tok", "scope": "repo"})
        if request.url.path == "/user":
            return httpx.Response(200, json={"id": 1, "login": "octo"})
        if request.url.path == "/user/repos":
            calls["repos"] += 1
            if calls["repos"] == 1:
                return httpx.Response(503, json={"message": "transient"})
            if request.url.params.get("page") == "2":
                return httpx.Response(
                    429,
                    headers={"Retry-After": "60"},
                    json={"message": "rate limit"},
                )
            return httpx.Response(
                200,
                headers={"Link": '<https://api.github.com/user/repos?page=2>; rel="next"'},
                json=[
                    {
                        "id": 100,
                        "name": "demo",
                        "full_name": "octo/demo",
                        "owner": {"login": "octo"},
                        "private": True,
                        "default_branch": "main",
                        "html_url": "https://github.com/octo/demo",
                        "description": "Demo repo",
                    }
                ],
            )
        if request.url.path == "/repos/octo/demo/branches":
            return httpx.Response(
                200,
                json=[{"name": "main", "commit": {"sha": "sha1"}, "protected": True}],
            )
        if request.url.path == "/repos/octo/revoked/branches":
            return httpx.Response(401, json={"message": "Bad credentials"})
        return httpx.Response(404)

    _store, _owner, _other, _ub, _s, client = _make_mock_app(handler)
    _connect_owner_github(client)

    # First call succeeds after transient 503 retry
    repos_res = client.get("/github/repositories?page=1&per_page=10")
    assert repos_res.status_code == 200
    assert repos_res.json()["has_next"] is True
    assert repos_res.json()["items"][0]["full_name"] == "octo/demo"

    # Rate limit mapped to 429 + Retry-After
    rl_res = client.get("/github/repositories?page=2")
    assert rl_res.status_code == 429
    assert rl_res.headers["retry-after"] == "60"

    # Branches
    br_res = client.get("/github/repositories/octo/demo/branches")
    assert br_res.status_code == 200
    assert br_res.json()[0]["name"] == "main"

    # Revoked token mapped to 401
    assert client.get("/github/repositories/octo/revoked/branches").status_code == 401


def test_github_import_security_and_rollback() -> None:
    blobs = {
        "b1": base64.b64encode(b"print('hello')\n").decode(),
        "bin": base64.b64encode(b"\x89PNG\x00\x01\xff").decode(),
    }

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/login/oauth/access_token":
            return httpx.Response(200, json={"access_token": "gho_imp", "scope": "repo"})
        if path == "/user":
            return httpx.Response(200, json={"id": 1, "login": "octo"})
        if path == "/repos/octo/good":
            return httpx.Response(
                200,
                json={
                    "id": 200,
                    "name": "good",
                    "full_name": "octo/good",
                    "owner": {"login": "octo"},
                    "private": False,
                    "default_branch": "main",
                    "html_url": "https://github.com/octo/good",
                },
            )
        if path == "/repos/octo/good/branches/main":
            return httpx.Response(200, json={"commit": {"sha": "commit-1"}})
        if path == "/repos/octo/good/git/trees/commit-1":
            return httpx.Response(
                200,
                json={
                    "truncated": False,
                    "tree": [
                        {"path": "src", "mode": "040000", "type": "tree", "sha": "t1", "size": 0},
                        {"path": "src/main.py", "mode": "100644", "type": "blob", "sha": "b1", "size": 15},
                        {"path": "logo.png", "mode": "100644", "type": "blob", "sha": "bin", "size": 7},
                    ],
                },
            )
        if path.startswith("/repos/octo/good/git/blobs/"):
            sha = path.rsplit("/", 1)[-1]
            return httpx.Response(200, json={"encoding": "base64", "content": blobs[sha]})
        if path == "/repos/octo/symlink":
            return httpx.Response(
                200,
                json={
                    "id": 201,
                    "name": "symlink",
                    "full_name": "octo/symlink",
                    "owner": {"login": "octo"},
                    "private": False,
                    "default_branch": "main",
                    "html_url": "https://github.com/octo/symlink",
                },
            )
        if path == "/repos/octo/symlink/branches/main":
            return httpx.Response(200, json={"commit": {"sha": "commit-sym"}})
        if path == "/repos/octo/symlink/git/trees/commit-sym":
            return httpx.Response(
                200,
                json={
                    "truncated": False,
                    "tree": [
                        {"path": "badlink", "mode": "120000", "type": "blob", "sha": "b1", "size": 5},
                    ],
                },
            )
        return httpx.Response(404)

    store, _owner, _other, _ub, _s, client = _make_mock_app(handler)
    _connect_owner_github(client)

    # Good import skips binary logo.png cleanly
    imp_res = client.post("/projects/github/import", json={"owner": "octo", "repo": "good"})
    assert imp_res.status_code == 201
    data = imp_res.json()
    assert data["imported_files"] == 1
    assert data["skipped_files"] == ["logo.png"]
    pid = data["project_id"]
    assert store.get_file_by_path(pid, "src/main.py").content == "print('hello')\n"
    assert store.get_repository_link(pid).last_synced_sha == "commit-1"

    # Symlink repo rejected without creating partial project
    project_count_before = len(store.projects)
    sym_res = client.post("/projects/github/import", json={"owner": "octo", "repo": "symlink"})
    assert sym_res.status_code == 400
    assert len(store.projects) == project_count_before


def test_github_push_and_pull_sync_and_conflict_handling() -> None:
    remote_state: dict[str, Any] = {
        "head_sha": "sha-1",
        "trees": {
            "sha-1": [
                {"path": "app.py", "mode": "100644", "type": "blob", "sha": "b_app1", "size": 10},
            ],
            "sha-2": [
                {"path": "app.py", "mode": "100644", "type": "blob", "sha": "b_app2", "size": 12},
                {"path": "new.py", "mode": "100644", "type": "blob", "sha": "b_new", "size": 8},
            ],
        },
        "blobs": {
            "b_app1": base64.b64encode(b"v = 1\n").decode(),
            "b_app2": base64.b64encode(b"v = 2\n").decode(),
            "b_new": base64.b64encode(b"x = 9\n").decode(),
        },
    }

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/login/oauth/access_token":
            return httpx.Response(200, json={"access_token": "gho_sync", "scope": "repo"})
        if path == "/user":
            return httpx.Response(200, json={"id": 1, "login": "octo"})
        if path == "/repos/octo/sync":
            return httpx.Response(
                200,
                json={
                    "id": 300,
                    "name": "sync",
                    "full_name": "octo/sync",
                    "owner": {"login": "octo"},
                    "private": False,
                    "default_branch": "main",
                    "html_url": "https://github.com/octo/sync",
                },
            )
        if path == "/repos/octo/sync/branches/main":
            return httpx.Response(200, json={"commit": {"sha": remote_state["head_sha"]}})
        if path.startswith("/repos/octo/sync/git/trees/"):
            sha = path.rsplit("/", 1)[-1]
            return httpx.Response(200, json={"truncated": False, "tree": remote_state["trees"][sha]})
        if path.startswith("/repos/octo/sync/git/blobs/") and request.method == "GET":
            sha = path.rsplit("/", 1)[-1]
            return httpx.Response(200, json={"encoding": "base64", "content": remote_state["blobs"][sha]})
        if path == "/repos/octo/sync/git/blobs" and request.method == "POST":
            return httpx.Response(201, json={"sha": "b_pushed"})
        if path == "/repos/octo/sync/git/trees" and request.method == "POST":
            return httpx.Response(201, json={"sha": "tree_pushed"})
        if path == "/repos/octo/sync/git/commits" and request.method == "POST":
            return httpx.Response(201, json={"sha": "sha-pushed"})
        if path == "/repos/octo/sync/git/refs/heads/main" and request.method == "PATCH":
            remote_state["head_sha"] = "sha-pushed"
            return httpx.Response(200, json={"object": {"sha": "sha-pushed"}})
        return httpx.Response(404)

    store, owner, other, user_box, _s, client = _make_mock_app(handler)
    _connect_owner_github(client)

    imp = client.post("/projects/github/import", json={"owner": "octo", "repo": "sync"}).json()
    pid = imp["project_id"]

    # Collaborator (editor) cannot push using owner's GitHub connection
    store.upsert_member(project_id=pid, user_id=other.id, role=ProjectRole.EDITOR, invited_by=owner.id)
    user_box["user"] = other
    assert (
        client.post(f"/projects/{pid}/github/push", json={"commit_message": "stolen"}).status_code
        == 403
    )

    # Owner edits locally and pushes cleanly
    user_box["user"] = owner
    app_file = store.get_file_by_path(pid, "app.py")
    store.update_file(project_id=pid, file_id=app_file.id, content="v = local\n", update_content=True)
    push_res = client.post(f"/projects/{pid}/github/push", json={"commit_message": "local edit"})
    assert push_res.status_code == 200
    assert push_res.json()["commit_sha"] == "sha-pushed"

    # Simulate remote advancing to sha-2 while local baseline was sha-pushed -> push fails 409
    remote_state["head_sha"] = "sha-2"
    push_conflict = client.post(f"/projects/{pid}/github/push", json={"commit_message": "stale"})
    assert push_conflict.status_code == 409

    # Reset baseline to sha-1 and modify app.py locally -> pull detects both-modified 409 conflict
    link = store.get_repository_link(pid)
    store.upsert_repository_link(
        project_id=pid,
        github_connection_id=link.github_connection_id,
        repository_id=link.repository_id,
        repository_full_name=link.repository_full_name,
        default_branch=link.default_branch,
        selected_branch=link.selected_branch,
        last_synced_sha="sha-1",
        sync_metadata={"file_hashes": {"app.py": store.get_file_by_path(pid, "app.py") and __import__("hashlib").sha256(b"v = 1\n").hexdigest()}},
    )
    pull_conflict = client.post(f"/projects/{pid}/github/pull")
    assert pull_conflict.status_code == 409
    assert "app.py" in pull_conflict.json()["conflict"]["conflicting_paths"]
    assert store.get_file_by_path(pid, "app.py").content == "v = local\n"  # untouched!

    # Reset local app.py back to base -> clean pull applies sha-2 and is idempotent on repeat
    store.update_file(project_id=pid, file_id=app_file.id, content="v = 1\n", update_content=True)
    pull_ok = client.post(f"/projects/{pid}/github/pull")
    assert pull_ok.status_code == 200
    assert pull_ok.json()["updated_files"] == 1
    assert pull_ok.json()["added_files"] == 1
    assert store.get_file_by_path(pid, "app.py").content == "v = 2\n"
    assert store.get_file_by_path(pid, "new.py").content == "x = 9\n"

    pull_repeat = client.post(f"/projects/{pid}/github/pull")
    assert pull_repeat.status_code == 200
    assert pull_repeat.json()["added_files"] == 0
    assert pull_repeat.json()["updated_files"] == 0
