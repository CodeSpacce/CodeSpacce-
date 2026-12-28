import gzip
import io
import zipfile

from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.orm import Session, attributes

from app.database import Settings, engine
from app.models import File, Folder, Project
from app.services import file_service
from tests.conftest import issue_auth_headers


def _create_project_with_large_files(
    db: Session,
    owner_id: int,
    *,
    name: str = "GZip Test Project",
    file_count: int = 12,
    content_size: int = 2000,
) -> tuple[Project, list[File]]:
    project = Project(name=name, description="Compression and projection test", owner_id=owner_id)
    db.add(project)
    db.flush()

    folder = Folder(name="src", project_id=project.id, parent_folder_id=None)
    db.add(folder)
    db.flush()

    created_files: list[File] = []
    for idx in range(file_count):
        body = f"# file {idx}\n" + ("print('hello world')\n" * (content_size // 20))
        f = File(
            name=f"module_{idx:02d}.py",
            file_path=f"src/module_{idx:02d}.py",
            language="python",
            content=body,
            project_id=project.id,
            folder_id=folder.id,
        )
        db.add(f)
        created_files.append(f)

    db.commit()
    for f in created_files:
        db.refresh(f)
    return project, created_files


def test_large_json_response_is_gzip_compressed_and_semantically_identical(
    workspace_client: TestClient,
    workspace_db: Session,
    workspace_settings: Settings,
) -> None:
    user, headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="GZip User",
        email="gzip@example.com",
        google_id="google-gzip-1",
    )
    project, created_files = _create_project_with_large_files(
        workspace_db,
        user.id,
        file_count=12,
    )

    resp_identity = workspace_client.get(
        f"/projects/{project.id}/files",
        headers={**headers, "Accept-Encoding": "identity"},
    )
    assert resp_identity.status_code == 200
    assert "content-encoding" not in resp_identity.headers

    resp = workspace_client.get(
        f"/projects/{project.id}/files",
        headers={**headers, "Accept-Encoding": "gzip"},
    )
    assert resp.status_code == 200
    assert resp.headers.get("content-encoding") == "gzip"

    # TestClient transparently decompresses gzip; verify byte-for-byte equivalence
    assert resp.content == resp_identity.content
    data = resp.json()
    assert len(data) == len(created_files)
    expected_keys = {
        "id",
        "name",
        "file_path",
        "language",
        "project_id",
        "folder_id",
        "version",
        "created_at",
        "updated_at",
    }
    for item in data:
        assert expected_keys.issubset(item.keys())
        assert "content" not in item


def test_small_response_below_threshold_is_not_gzip_compressed(
    workspace_client: TestClient,
) -> None:
    resp = workspace_client.get("/health", headers={"Accept-Encoding": "gzip"})
    assert resp.status_code == 200
    assert resp.json() == {"status": "healthy"}
    assert "content-encoding" not in resp.headers


def test_zip_export_is_not_double_compressed_by_gzip_middleware(
    workspace_client: TestClient,
    workspace_db: Session,
    workspace_settings: Settings,
) -> None:
    user, headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="Zip User",
        email="zip@example.com",
        google_id="google-zip-1",
    )
    project, created_files = _create_project_with_large_files(
        workspace_db,
        user.id,
        file_count=6,
        content_size=3000,
    )

    resp = workspace_client.get(
        f"/projects/{project.id}/export",
        headers={**headers, "Accept-Encoding": "gzip"},
    )
    assert resp.status_code == 200
    assert resp.headers.get("content-type", "").startswith("application/zip")
    assert "content-encoding" not in resp.headers

    # Raw bytes must be a valid ZIP archive directly (not gzip-wrapped)
    with zipfile.ZipFile(io.BytesIO(resp.content), "r") as zf:
        file_names = [n for n in zf.namelist() if not n.endswith("/")]
        assert len(file_names) == len(created_files)
        assert any(name.endswith("module_00.py") for name in file_names)

    # Confirm raw bytes do not start with gzip magic header (0x1f 0x8b)
    assert not resp.content.startswith(b"\x1f\x8b")


def test_folder_zip_export_is_not_double_compressed_by_gzip_middleware(
    workspace_client: TestClient,
    workspace_db: Session,
    workspace_settings: Settings,
) -> None:
    user, headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="Folder Zip User",
        email="folder-zip@example.com",
        google_id="google-folder-zip-1",
    )
    project, created_files = _create_project_with_large_files(
        workspace_db,
        user.id,
        file_count=4,
        content_size=3000,
    )
    folder_id = created_files[0].folder_id
    assert folder_id is not None

    resp = workspace_client.get(
        f"/projects/{project.id}/folders/{folder_id}/export",
        headers={**headers, "Accept-Encoding": "gzip"},
    )
    assert resp.status_code == 200
    assert resp.headers.get("content-type", "").startswith("application/zip")
    assert "content-encoding" not in resp.headers
    assert not resp.content.startswith(b"\x1f\x8b")

    with zipfile.ZipFile(io.BytesIO(resp.content), "r") as zf:
        file_names = [n for n in zf.namelist() if not n.endswith("/")]
        assert len(file_names) == len(created_files)
        assert any(name.endswith("module_00.py") for name in file_names)


def test_list_project_files_excludes_content_from_sql_and_does_not_lazy_load(
    workspace_client: TestClient,
    workspace_db: Session,
    workspace_settings: Settings,
) -> None:
    user, headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="Proj User",
        email="proj@example.com",
        google_id="google-proj-1",
    )
    project, created_files = _create_project_with_large_files(
        workspace_db,
        user.id,
        file_count=2,
        content_size=1500,
    )

    # Expire session identity map so list_project_files must query DB freshly
    workspace_db.expire_all()

    executed_sql: list[str] = []

    def _capture_sql(_conn, _cursor, statement, _parameters, _context, _executemany):
        executed_sql.append(statement)

    event.listen(engine, "before_cursor_execute", _capture_sql)
    try:
        listed = file_service.list_project_files(
            workspace_db,
            project_id=project.id,
            owner_id=user.id,
        )
    finally:
        event.remove(engine, "before_cursor_execute", _capture_sql)

    assert len(listed) == 2
    file_selects = [sql for sql in executed_sql if "FROM files" in sql]
    assert len(file_selects) == 1
    assert "files.content" not in file_selects[0]

    # Verify File.content was not loaded into instance state
    for obj in listed:
        state = attributes.instance_state(obj)
        assert "content" in state.unloaded

    # GET file-detail still returns full content
    detail_resp = workspace_client.get(
        f"/projects/{project.id}/files/{created_files[0].id}",
        headers={**headers, "Accept-Encoding": "gzip"},
    )
    assert detail_resp.status_code == 200
    assert detail_resp.json()["content"] == created_files[0].content


def test_file_list_and_detail_ownership_isolation_intact(
    workspace_client: TestClient,
    workspace_db: Session,
    workspace_settings: Settings,
) -> None:
    owner, _owner_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="Owner",
        email="owner-gzip@example.com",
        google_id="google-owner-gzip",
    )
    _outsider, outsider_headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="Outsider",
        email="outsider-gzip@example.com",
        google_id="google-outsider-gzip",
    )
    project, created_files = _create_project_with_large_files(
        workspace_db,
        owner.id,
        file_count=1,
    )

    assert (
        workspace_client.get(
            f"/projects/{project.id}/files",
            headers=outsider_headers,
        ).status_code
        == 403
    )
    assert (
        workspace_client.get(
            f"/projects/{project.id}/files/{created_files[0].id}",
            headers=outsider_headers,
        ).status_code
        == 403
    )
    # Keep gzip import verified by testing raw gzip decompression helper
    compressed = gzip.compress(b'{"ok":true}')
    assert gzip.decompress(compressed) == b'{"ok":true}'


def test_cors_exposes_content_disposition_and_total_count_headers():
    from app.main import app, settings

    allowed_origin = settings.cors_origins[0] if settings.cors_origins else "http://localhost:5173"
    with TestClient(app) as client:
        resp = client.get("/health", headers={"Origin": allowed_origin})
        assert resp.status_code == 200
        assert resp.headers.get("access-control-allow-origin") == allowed_origin
        assert resp.headers.get("access-control-allow-credentials") == "true"

        exposed = {
            h.strip().lower()
            for h in resp.headers.get("access-control-expose-headers", "").split(",")
            if h.strip()
        }
        assert "content-disposition" in exposed
        assert "x-total-count" in exposed

        preflight = client.options(
            "/projects",
            headers={
                "Origin": allowed_origin,
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Headers": "Authorization, Content-Type, X-Request-ID",
            },
        )
        assert preflight.status_code == 200
        assert preflight.headers.get("access-control-allow-origin") == allowed_origin
        assert preflight.headers.get("access-control-allow-credentials") == "true"
