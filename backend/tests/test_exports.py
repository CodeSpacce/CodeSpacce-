"""API tests for single-file downloads and streaming project/folder ZIP exports."""

from __future__ import annotations

import io
import zipfile

from fastapi.testclient import TestClient

from app.routes.exports import router as exports_router
from tests.d4_fixtures import InMemoryWorkspaceStore, build_d4_test_app, make_test_settings


def _setup_export_env():
    store = InMemoryWorkspaceStore(rbac_active=False)
    owner = store.seed_user(name="Owner", email="owner@example.com")
    other = store.seed_user(name="Other", email="other@example.com")
    project = store.create_project(name="My App", description="Demo", owner_id=owner.id)
    src = store.create_folder(project_id=project.id, name="src", parent_folder_id=None)
    utils = store.create_folder(project_id=project.id, name="utils", parent_folder_id=src.id)
    empty_dir = store.create_folder(project_id=project.id, name="empty_dir", parent_folder_id=None)
    f_root = store.create_file(
        project_id=project.id,
        folder_id=None,
        name="main.py",
        file_path="main.py",
        language="python",
        content="print('root')\n",
    )
    f_nested = store.create_file(
        project_id=project.id,
        folder_id=utils.id,
        name="main.py",
        file_path="src/utils/main.py",
        language="python",
        content="print('nested')\n",
    )
    user_box = {"user": owner}
    settings = make_test_settings()
    app = build_d4_test_app(store, user_box, settings, exports_router)
    client = TestClient(app)
    return store, owner, other, project, src, utils, empty_dir, f_root, f_nested, user_box, settings, client


def test_single_file_download_success_headers_and_auth() -> None:
    store, owner, other, project, _src, _utils, _empty, f_root, _f_nested, user_box, _s, client = (
        _setup_export_env()
    )

    res = client.get(f"/projects/{project.id}/files/{f_root.id}/download")
    assert res.status_code == 200
    assert res.text == "print('root')\n"
    assert res.headers["content-disposition"] == 'attachment; filename="main.py"'
    assert res.headers["x-content-type-options"] == "nosniff"
    assert res.headers["cache-control"] == "no-store"

    # Cross-project isolation
    other_project = store.create_project(name="Other", description=None, owner_id=owner.id)
    assert (
        client.get(f"/projects/{other_project.id}/files/{f_root.id}/download").status_code == 404
    )

    # Missing file / project
    assert client.get(f"/projects/{project.id}/files/9999/download").status_code == 404
    assert client.get("/projects/9999/files/1/download").status_code == 404

    # Unauthorized user (owner-only while RBAC inactive)
    user_box["user"] = other
    assert client.get(f"/projects/{project.id}/files/{f_root.id}/download").status_code == 403

    # Unauthenticated
    user_box["user"] = None
    assert client.get(f"/projects/{project.id}/files/{f_root.id}/download").status_code == 401


def test_project_zip_export_preserves_nested_and_empty_dirs_and_duplicates() -> None:
    _store, _owner, other, project, _src, _utils, _empty, _f_root, _f_nested, user_box, _s, client = (
        _setup_export_env()
    )

    res = client.get(f"/projects/{project.id}/export")
    assert res.status_code == 200
    assert res.headers["content-type"] == "application/zip"
    assert res.headers["content-disposition"] == 'attachment; filename="My App.zip"'
    assert res.headers["x-content-type-options"] == "nosniff"

    with zipfile.ZipFile(io.BytesIO(res.content), "r") as zf:
        names = set(zf.namelist())
        assert "My App/main.py" in names
        assert "My App/src/utils/main.py" in names
        assert "My App/empty_dir/" in names
        assert zf.read("My App/main.py") == b"print('root')\n"
        assert zf.read("My App/src/utils/main.py") == b"print('nested')\n"

    user_box["user"] = other
    assert client.get(f"/projects/{project.id}/export").status_code == 403


def test_folder_zip_export_and_empty_project() -> None:
    store, owner, _other, project, src, _utils, _empty, _f_root, _f_nested, _ub, _s, client = (
        _setup_export_env()
    )

    res = client.get(f"/projects/{project.id}/folders/{src.id}/export")
    assert res.status_code == 200
    assert res.headers["content-disposition"] == 'attachment; filename="src.zip"'
    with zipfile.ZipFile(io.BytesIO(res.content), "r") as zf:
        names = set(zf.namelist())
        assert "src/utils/main.py" in names
        assert "main.py" not in names and "src/main.py" not in names

    # Missing folder
    assert client.get(f"/projects/{project.id}/folders/9999/export").status_code == 404

    # Empty project exports valid empty ZIP
    empty_proj = store.create_project(name="EmptyProj", description=None, owner_id=owner.id)
    empty_res = client.get(f"/projects/{empty_proj.id}/export")
    assert empty_res.status_code == 200
    with zipfile.ZipFile(io.BytesIO(empty_res.content), "r") as zf:
        assert zf.namelist() == []


def test_export_rejects_traversal_and_oversized_archives() -> None:
    store, owner, _other, project, _src, _utils, _empty, _f_root, _f_nested, _ub, _s, client = (
        _setup_export_env()
    )

    # Inject unsafe path directly into store to verify defense-in-depth at export boundary
    store.create_file(
        project_id=project.id,
        folder_id=None,
        name="evil",
        file_path="../../etc/passwd",
        language="text",
        content="bad",
    )
    assert client.get(f"/projects/{project.id}/export").status_code == 400

    # Oversized archive limit
    big_proj = store.create_project(name="BigProj", description=None, owner_id=owner.id)
    store.create_file(
        project_id=big_proj.id,
        folder_id=None,
        name="big.txt",
        file_path="big.txt",
        language="text",
        content="x" * 2048,
    )
    tight_settings = make_test_settings(max_export_archive_bytes=1024)
    tight_app = build_d4_test_app(store, {"user": owner}, tight_settings, exports_router)
    tight_client = TestClient(tight_app)
    assert tight_client.get(f"/projects/{big_proj.id}/export").status_code == 413

    # Max file count limit
    count_settings = make_test_settings(max_export_file_count=1)
    count_app = build_d4_test_app(store, {"user": owner}, count_settings, exports_router)
    count_client = TestClient(count_app)
    store.create_file(
        project_id=big_proj.id,
        folder_id=None,
        name="second.txt",
        file_path="second.txt",
        language="text",
        content="y",
    )
    assert count_client.get(f"/projects/{big_proj.id}/export").status_code == 413
