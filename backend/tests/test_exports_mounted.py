"""Integration tests verifying exports_router mounted on backend/app/main.py."""

from __future__ import annotations

from collections.abc import Generator
import io
import zipfile

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import get_db
from app.integrations.backend_contracts import UserDTO, get_authenticated_user
from app.main import app
from app.models.file import File
from app.models.folder import Folder
from app.models.project import Project
from app.models.project_member import ProjectMember
from app.models.user import User


def _build_sqlite_test_session_factory():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    tables = [
        User.__table__,
        Project.__table__,
        ProjectMember.__table__,
        Folder.__table__,
        File.__table__,
    ]
    for table in tables:
        table.create(bind=engine)
    return engine, sessionmaker(bind=engine, autocommit=False, autoflush=False, expire_on_commit=False)


def test_mounted_exports_unauthenticated_returns_401() -> None:
    app.dependency_overrides.clear()
    with TestClient(app) as client:
        res_proj = client.get("/projects/1/export")
        res_folder = client.get("/projects/1/folders/1/export")
        res_file = client.get("/projects/1/files/1/download")
        assert res_proj.status_code == 401
        assert res_folder.status_code == 401
        assert res_file.status_code == 401


def test_mounted_sqlalchemy_export_routes_zip_hierarchy_empty_missing_and_forbidden() -> None:
    engine, factory = _build_sqlite_test_session_factory()
    db = factory()
    try:
        owner = User(name="Owner One", email="owner1@example.com")
        other = User(name="Other Two", email="other2@example.com")
        db.add_all([owner, other])
        db.flush()

        project = Project(name="Demo Workspace", description="Export test", owner_id=owner.id)
        empty_project = Project(name="Empty Workspace", description=None, owner_id=owner.id)
        db.add_all([project, empty_project])
        db.flush()

        src_dir = Folder(name="src", project_id=project.id, parent_folder_id=None)
        db.add(src_dir)
        db.flush()

        nested_dir = Folder(name="utils", project_id=project.id, parent_folder_id=src_dir.id)
        empty_dir = Folder(name="empty_dir", project_id=project.id, parent_folder_id=None)
        db.add_all([nested_dir, empty_dir])
        db.flush()

        root_file = File(
            name="README.md",
            file_path="README.md",
            language="markdown",
            content="# Demo\n",
            project_id=project.id,
            folder_id=None,
        )
        nested_file = File(
            name="helpers.py",
            file_path="src/utils/helpers.py",
            language="python",
            content="def add(a, b):\n    return a + b\n",
            project_id=project.id,
            folder_id=nested_dir.id,
        )
        db.add_all([root_file, nested_file])
        db.commit()

        user_box: dict[str, User] = {"user": owner}

        def _override_db() -> Generator[Session, None, None]:
            yield db

        def _override_user() -> UserDTO:
            u = user_box["user"]
            return UserDTO(id=u.id, name=u.name, email=u.email)

        app.dependency_overrides[get_db] = _override_db
        app.dependency_overrides[get_authenticated_user] = _override_user

        with TestClient(app) as client:
            # CORS exposes Content-Disposition header
            res = client.get(
                f"/projects/{project.id}/export",
                headers={"Origin": "http://localhost:5173"},
            )
            assert res.status_code == 200
            assert res.headers["content-type"] == "application/zip"
            assert res.headers["content-disposition"] == 'attachment; filename="Demo Workspace.zip"'
            assert "Content-Disposition" in res.headers.get("access-control-expose-headers", "")

            with zipfile.ZipFile(io.BytesIO(res.content), "r") as zf:
                assert zf.testzip() is None
                names = set(zf.namelist())
                assert "Demo Workspace/README.md" in names
                assert "Demo Workspace/src/utils/helpers.py" in names
                assert "Demo Workspace/empty_dir/" in names
                assert zf.read("Demo Workspace/README.md") == b"# Demo\n"
                assert zf.read("Demo Workspace/src/utils/helpers.py") == b"def add(a, b):\n    return a + b\n"

            # Selected folder subtree export
            folder_res = client.get(f"/projects/{project.id}/folders/{src_dir.id}/export")
            assert folder_res.status_code == 200
            assert folder_res.headers["content-disposition"] == 'attachment; filename="src.zip"'
            with zipfile.ZipFile(io.BytesIO(folder_res.content), "r") as zf:
                assert zf.testzip() is None
                folder_names = set(zf.namelist())
                assert "src/utils/helpers.py" in folder_names
                assert "Demo Workspace/README.md" not in folder_names
                assert "README.md" not in folder_names

            # Empty project exports valid empty archive
            empty_res = client.get(f"/projects/{empty_project.id}/export")
            assert empty_res.status_code == 200
            with zipfile.ZipFile(io.BytesIO(empty_res.content), "r") as zf:
                assert zf.namelist() == []

            # Missing project / missing folder -> 404 JSON
            assert client.get("/projects/99999/export").status_code == 404
            missing_folder = client.get(f"/projects/{project.id}/folders/99999/export")
            assert missing_folder.status_code == 404
            assert "Folder not found" in missing_folder.json()["detail"]

            # Unauthorized non-owner -> 403 JSON
            user_box["user"] = other
            forbidden = client.get(f"/projects/{project.id}/export")
            assert forbidden.status_code == 403
            assert "permission" in forbidden.json()["detail"].lower()
            assert (
                client.get(f"/projects/{project.id}/folders/{src_dir.id}/export").status_code
                == 403
            )
    finally:
        app.dependency_overrides.clear()
        db.close()
        engine.dispose()
