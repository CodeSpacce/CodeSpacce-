from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import inspect, text
from sqlalchemy.orm import Session

from app.database import Base, SessionLocal, engine
from app.database.config import Settings
from app.main import app
from app.models import File, Folder, Project, User


@pytest.fixture()
def client() -> Generator[TestClient, None, None]:
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture()
def db_session() -> Generator[Session, None, None]:
    connection = engine.connect()
    transaction = connection.begin()
    session = Session(bind=connection)
    try:
        yield session
    finally:
        session.close()
        transaction.rollback()
        connection.close()


def test_home_endpoint(client: TestClient) -> None:
    response = client.get("/")
    assert response.status_code == 200
    assert response.json() == {"message": "Coding Platform Backend is Running!"}


def test_health_endpoint(client: TestClient) -> None:
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "healthy"}


def test_docs_endpoint(client: TestClient) -> None:
    response = client.get("/docs")
    assert response.status_code == 200


def test_database_health_endpoint(client: TestClient) -> None:
    response = client.get("/health/db")
    assert response.status_code == 200
    assert response.json() == {"status": "healthy", "database": "connected"}


def test_settings_requires_credentials() -> None:
    settings = Settings(_env_file=None, postgres_password=None, database_url=None)
    with pytest.raises(ValueError, match="Database configuration missing"):
        _ = settings.resolved_database_url


def test_models_registered_in_metadata() -> None:
    expected_tables = {"users", "projects", "folders", "files"}
    assert expected_tables.issubset(Base.metadata.tables.keys())

    assert {"id", "name", "email", "profile_image", "google_id", "created_at", "updated_at"}.issubset(
        User.__table__.columns.keys()
    )
    assert {"id", "name", "description", "owner_id", "created_at", "updated_at"}.issubset(
        Project.__table__.columns.keys()
    )
    assert {"id", "name", "project_id", "parent_folder_id", "created_at", "updated_at"}.issubset(
        Folder.__table__.columns.keys()
    )
    assert {
        "id",
        "name",
        "file_path",
        "language",
        "content",
        "project_id",
        "folder_id",
        "created_at",
        "updated_at",
    }.issubset(File.__table__.columns.keys())


def test_database_tables_exist_after_migration() -> None:
    inspector = inspect(engine)
    table_names = set(inspector.get_table_names())
    assert {"users", "projects", "folders", "files", "alembic_version"}.issubset(table_names)


def test_orm_relationships_roundtrip(db_session: Session) -> None:
    user = User(name="Alice", email="alice@example.com")
    db_session.add(user)
    db_session.flush()

    project = Project(name="Demo Workspace", description="Test workspace", owner_id=user.id)
    db_session.add(project)
    db_session.flush()

    root_folder = Folder(name="src", project_id=project.id)
    db_session.add(root_folder)
    db_session.flush()

    nested_folder = Folder(name="utils", project_id=project.id, parent_folder_id=root_folder.id)
    db_session.add(nested_folder)
    db_session.flush()

    code_file = File(
        name="main.py",
        file_path="src/utils/main.py",
        language="python",
        content="print('hello')",
        project_id=project.id,
        folder_id=nested_folder.id,
    )
    db_session.add(code_file)
    db_session.flush()

    assert project.owner == user
    assert root_folder.subfolders == [nested_folder]
    assert nested_folder.parent_folder == root_folder
    assert nested_folder.files == [code_file]
    assert db_session.execute(text("SELECT 1")).scalar_one() == 1


def test_session_local_creates_working_session() -> None:
    with SessionLocal() as session:
        assert session.execute(text("SELECT 1")).scalar_one() == 1
