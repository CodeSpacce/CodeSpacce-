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


def test_export_preflight_rejects_oversized_counts_and_sizes_before_loading_content(
    monkeypatch,
) -> None:
    from app.database.config import Settings
    from app.services import export_service
    from app.services.exceptions import PayloadTooLargeError
    from tests.d4_fixtures import InMemoryWorkspaceStore

    store = InMemoryWorkspaceStore()
    owner = store.seed_user(name="Export Owner", email="exp-owner@example.com")
    project = store.create_project(name="Limits Proj", description=None, owner_id=owner.id)
    target_dir = store.create_folder(project_id=project.id, name="target", parent_folder_id=None)
    sibling_dir = store.create_folder(project_id=project.id, name="sibling", parent_folder_id=None)

    store.create_file(
        project_id=project.id,
        folder_id=target_dir.id,
        name="small.py",
        file_path="target/small.py",
        language="python",
        content="print(1)\n",
    )
    store.create_file(
        project_id=project.id,
        folder_id=sibling_dir.id,
        name="huge.txt",
        file_path="sibling/huge.txt",
        language="plaintext",
        content="x" * 1500,
    )
    store.create_file(
        project_id=project.id,
        folder_id=sibling_dir.id,
        name="extra.txt",
        file_path="sibling/extra.txt",
        language="plaintext",
        content="y" * 10,
    )

    list_files_calls = 0
    orig_list_files = store.list_files

    def spy_list_files(pid: int):
        nonlocal list_files_calls
        list_files_calls += 1
        return orig_list_files(pid)

    monkeypatch.setattr(store, "list_files", spy_list_files)

    # 1. File count limit exceeded -> 413 before list_files()
    count_settings = Settings(
        _env_file=None,
        postgres_password="local_dev_password",
        max_export_file_count=2,
        max_export_archive_bytes=10_000,
    )
    try:
        export_service.export_project_zip(
            store,
            project_id=project.id,
            user_id=owner.id,
            settings=count_settings,
        )
        raise AssertionError("Expected PayloadTooLargeError for file count")
    except PayloadTooLargeError:
        pass
    assert list_files_calls == 0

    # 2. Archive size limit exceeded -> 413 before list_files()
    size_settings = Settings(
        _env_file=None,
        postgres_password="local_dev_password",
        max_export_file_count=10,
        max_export_archive_bytes=1024,
    )
    try:
        export_service.export_project_zip(
            store,
            project_id=project.id,
            user_id=owner.id,
            settings=size_settings,
        )
        raise AssertionError("Expected PayloadTooLargeError for archive size")
    except PayloadTooLargeError:
        pass
    assert list_files_calls == 0

    # 3. Folder subtree export succeeds even when sibling folder exceeds limits
    # and never calls list_files()
    folder_zip = export_service.export_folder_zip(
        store,
        project_id=project.id,
        folder_id=target_dir.id,
        user_id=owner.id,
        settings=size_settings,
    )
    assert list_files_calls == 0
    raw_zip = b"".join(folder_zip.stream)
    with zipfile.ZipFile(io.BytesIO(raw_zip), "r") as zf:
        assert zf.testzip() is None
        assert "target/small.py" in set(zf.namelist())
        assert "sibling/huge.txt" not in set(zf.namelist())

    # 4. Folder subtree exceeding limit rejects before loading content
    list_files_calls = 0
    try:
        export_service.export_folder_zip(
            store,
            project_id=project.id,
            folder_id=sibling_dir.id,
            user_id=owner.id,
            settings=size_settings,
        )
        raise AssertionError("Expected PayloadTooLargeError for sibling subtree")
    except PayloadTooLargeError:
        pass
    assert list_files_calls == 0


def test_sqlalchemy_export_folder_subtree_scoping_and_atomic_limits(monkeypatch) -> None:
    from sqlalchemy import create_engine, event
    from sqlalchemy.orm import sessionmaker
    from sqlalchemy.pool import StaticPool

    from app.database.base import Base
    from app.database.config import Settings
    from app.integrations.sqlalchemy_export_store import SqlAlchemyExportStore
    from app.models.file import File
    from app.models.folder import Folder
    from app.models.project import Project
    from app.models.user import User
    from app.services import export_service
    from app.services.exceptions import PayloadTooLargeError

    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    db = SessionLocal()

    try:
        owner = User(name="SQL Owner", email="sql-owner@example.com", password_hash="x")
        db.add(owner)
        db.flush()

        project = Project(name="Scoped Export", description=None, owner_id=owner.id)
        db.add(project)
        db.flush()

        src_dir = Folder(name="src", project_id=project.id, parent_folder_id=None)
        other_dir = Folder(name="other", project_id=project.id, parent_folder_id=None)
        db.add_all([src_dir, other_dir])
        db.flush()

        nested_dir = Folder(name="nested", project_id=project.id, parent_folder_id=src_dir.id)
        db.add(nested_dir)
        db.flush()

        db.add_all(
            [
                File(
                    name="root.py",
                    file_path="src/root.py",
                    language="python",
                    content="print('root')\n",
                    project_id=project.id,
                    folder_id=src_dir.id,
                ),
                File(
                    name="deep.py",
                    file_path="src/nested/deep.py",
                    language="python",
                    content="print('deep')\n",
                    project_id=project.id,
                    folder_id=nested_dir.id,
                ),
                File(
                    name="unrelated.txt",
                    file_path="other/unrelated.txt",
                    language="plaintext",
                    content="U" * 5000,
                    project_id=project.id,
                    folder_id=other_dir.id,
                ),
                File(
                    name="README.md",
                    file_path="README.md",
                    language="markdown",
                    content="R" * 5000,
                    project_id=project.id,
                    folder_id=None,
                ),
            ]
        )
        db.commit()

        store = SqlAlchemyExportStore(db)
        executed_sql: list[str] = []

        def _capture_sql(conn, cursor, statement, parameters, context, executemany):
            executed_sql.append(statement)

        event.listen(engine, "before_cursor_execute", _capture_sql)
        try:
            bounded_settings = Settings(
                _env_file=None,
                postgres_password="local_dev_password",
                max_export_file_count=2,
                max_export_archive_bytes=1024,
            )
            folder_zip = export_service.export_folder_zip(
                store,
                project_id=project.id,
                folder_id=src_dir.id,
                user_id=owner.id,
                settings=bounded_settings,
            )
            raw_zip = b"".join(folder_zip.stream)
            with zipfile.ZipFile(io.BytesIO(raw_zip), "r") as zf:
                assert zf.testzip() is None
                names = set(zf.namelist())
                assert names == {"src/", "src/nested/", "src/root.py", "src/nested/deep.py"}
                assert "other/unrelated.txt" not in names
                assert "README.md" not in names

            file_queries = [q for q in executed_sql if "FROM files" in q]
            assert len(file_queries) == 1
            assert "folder_id IN" in file_queries[0]
            assert "CASE" in file_queries[0]

            # Project export exceeds both count and byte limits in a single query
            executed_sql.clear()
            try:
                export_service.export_project_zip(
                    store,
                    project_id=project.id,
                    user_id=owner.id,
                    settings=bounded_settings,
                )
                raise AssertionError("Expected PayloadTooLargeError for full project")
            except PayloadTooLargeError:
                pass
            file_queries = [q for q in executed_sql if "FROM files" in q]
            assert len(file_queries) == 1
            assert "CASE" in file_queries[0]
        finally:
            event.remove(engine, "before_cursor_execute", _capture_sql)
    finally:
        db.close()
        engine.dispose()


def test_export_atomic_retrieval_and_runtime_defense_in_depth(monkeypatch) -> None:
    from app.database.config import Settings
    from app.services import export_service
    from app.services.exceptions import PayloadTooLargeError
    from tests.d4_fixtures import InMemoryWorkspaceStore

    store = InMemoryWorkspaceStore()
    owner = store.seed_user(name="Concurrent Owner", email="conc-owner@example.com")
    project = store.create_project(name="Concurrent Proj", description=None, owner_id=owner.id)
    folder = store.create_folder(project_id=project.id, name="pkg", parent_folder_id=None)
    store.create_file(
        project_id=project.id,
        folder_id=folder.id,
        name="a.py",
        file_path="pkg/a.py",
        language="python",
        content="a" * 50,
    )

    settings = Settings(
        _env_file=None,
        postgres_password="local_dev_password",
        max_export_file_count=1,
        max_export_archive_bytes=1024,
    )

    # Simulate a concurrent file creation occurring right before atomic retrieval
    orig_load = store.load_export_files

    def concurrent_create_then_load(*args, **kwargs):
        store.create_file(
            project_id=project.id,
            folder_id=folder.id,
            name="b.py",
            file_path="pkg/b.py",
            language="python",
            content="b" * 1100,
        )
        return orig_load(*args, **kwargs)

    monkeypatch.setattr(store, "load_export_files", concurrent_create_then_load)
    try:
        export_service.export_folder_zip(
            store,
            project_id=project.id,
            folder_id=folder.id,
            user_id=owner.id,
            settings=settings,
        )
        raise AssertionError("Expected PayloadTooLargeError after concurrent file creation")
    except PayloadTooLargeError:
        pass

    # Runtime defense-in-depth in _build_zip_export still rejects oversized returns
    monkeypatch.setattr(
        store,
        "load_export_files",
        lambda *args, **kwargs: store.list_files(project.id),
    )
    try:
        export_service.export_project_zip(
            store,
            project_id=project.id,
            user_id=owner.id,
            settings=settings,
        )
        raise AssertionError("Expected runtime PayloadTooLargeError defense-in-depth")
    except PayloadTooLargeError:
        pass


def test_load_bounded_export_files_postgresql_limits_and_case_projection(
    workspace_db: Session,
    monkeypatch,
) -> None:
    import pytest

    from app.integrations.sqlalchemy_export_store import load_bounded_export_files
    from app.services.d4_exceptions import PayloadTooLargeError

    if workspace_db.bind is None or workspace_db.bind.dialect.name != "postgresql":
        pytest.skip("Requires PostgreSQL dialect")

    owner = User(
        name="PG Export Owner",
        email="pg-export-owner@example.com",
        password_hash="x",
    )
    workspace_db.add(owner)
    workspace_db.flush()

    project = Project(name="PG Export Proj", description=None, owner_id=owner.id)
    workspace_db.add(project)
    workspace_db.flush()

    src_dir = Folder(name="src", project_id=project.id, parent_folder_id=None)
    other_dir = Folder(name="other", project_id=project.id, parent_folder_id=None)
    workspace_db.add_all([src_dir, other_dir])
    workspace_db.flush()

    # "é" is 1 char / 2 UTF-8 bytes; "🚀" is 1 char / 4 UTF-8 bytes
    utf8_a = "héllo"  # 5 chars, 6 UTF-8 bytes
    utf8_b = "🚀" * 5  # 5 chars, 20 UTF-8 bytes
    workspace_db.add_all(
        [
            File(
                name="a.py",
                file_path="src/a.py",
                language="python",
                content=utf8_a,
                project_id=project.id,
                folder_id=src_dir.id,
            ),
            File(
                name="b.txt",
                file_path="other/b.txt",
                language="plaintext",
                content=utf8_b,
                project_id=project.id,
                folder_id=other_dir.id,
            ),
        ]
    )
    workspace_db.flush()

    captured_rows: list[list[object]] = []
    orig_execute = workspace_db.execute

    def spy_execute(statement, *args, **kwargs):
        result = orig_execute(statement, *args, **kwargs)
        orig_all = result.all

        def capture_all():
            rows = orig_all()
            captured_rows.append(rows)
            return rows

        monkeypatch.setattr(result, "all", capture_all)
        return result

    monkeypatch.setattr(workspace_db, "execute", spy_execute)

    # 1. File-count limit exceeded -> PayloadTooLargeError and NULL bounded_content
    captured_rows.clear()
    with pytest.raises(PayloadTooLargeError):
        load_bounded_export_files(
            workspace_db,
            project.id,
            max_files=1,
            max_bytes=10_000,
        )
    assert len(captured_rows) == 1
    assert len(captured_rows[0]) == 2
    assert all(row.bounded_content is None for row in captured_rows[0])

    # 2. Byte-size limit exceeded using UTF-8 OCTET_LENGTH (26 bytes > 15 bytes, even though 10 chars)
    captured_rows.clear()
    with pytest.raises(PayloadTooLargeError):
        load_bounded_export_files(
            workspace_db,
            project.id,
            max_files=10,
            max_bytes=15,
        )
    assert len(captured_rows) == 1
    assert len(captured_rows[0]) == 2
    assert all(row.bounded_content is None for row in captured_rows[0])

    # 3. Exact-boundary export succeeds (2 files, exactly 26 UTF-8 bytes)
    captured_rows.clear()
    exact_dtos = load_bounded_export_files(
        workspace_db,
        project.id,
        max_files=2,
        max_bytes=26,
    )
    assert [(d.file_path, d.content) for d in exact_dtos] == [
        ("other/b.txt", utf8_b),
        ("src/a.py", utf8_a),
    ]
    assert all(row.bounded_content is not None for row in captured_rows[0])

    # 4. Folder-scoped export returns only in-scope subtree FileDTO content
    scoped_dtos = load_bounded_export_files(
        workspace_db,
        project.id,
        max_files=1,
        max_bytes=6,
        folder_ids={src_dir.id},
    )
    assert [(d.file_path, d.content) for d in scoped_dtos] == [("src/a.py", utf8_a)]


def test_sqlalchemy_engine_pool_configuration() -> None:
    from app.database.session import engine, settings

    if not settings.resolved_database_url.startswith("sqlite"):
        assert engine.pool._recycle == 1800  # noqa: SLF001
        assert engine.pool._timeout == 30  # noqa: SLF001
        assert engine.pool._pre_ping is True  # noqa: SLF001
