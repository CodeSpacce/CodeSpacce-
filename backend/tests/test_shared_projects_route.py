"""Regression tests for GET /projects/shared (BUG-0006)."""

from __future__ import annotations

from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import MagicMock

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.database import get_db
from app.database.base import Base
from app.main import app
from app.models.file import File
from app.models.project import Project
from app.models.project_member import ProjectMember
from app.models.user import User
from app.routes.auth import get_current_user
from app.services import project_service


@pytest.fixture(autouse=True)
def _clear_overrides():
    app.dependency_overrides.clear()
    yield
    app.dependency_overrides.clear()


def test_get_projects_shared_requires_auth_not_422() -> None:
    client = TestClient(app)
    res = client.get("/projects/shared")
    assert res.status_code == 401


def test_get_projects_shared_route_precedes_project_id_route(monkeypatch) -> None:
    now = datetime.now(UTC)
    fake_user = SimpleNamespace(id=202, name="Collab", email="collab@example.com")
    app.dependency_overrides[get_current_user] = lambda: fake_user
    app.dependency_overrides[get_db] = lambda: MagicMock()

    monkeypatch.setattr(
        project_service,
        "list_shared_projects",
        lambda db, *, user_id: [
            {
                "id": 77,
                "name": "Shared Repo",
                "description": "Shared backend workspace",
                "language": "python",
                "file_count": 2,
                "owner_id": 101,
                "owner_name": "Alice Owner",
                "owner_email": "alice@example.com",
                "role": "editor",
                "created_at": now,
                "updated_at": now,
            }
        ],
    )

    client = TestClient(app)
    res = client.get("/projects/shared")
    assert res.status_code == 200
    body = res.json()
    assert len(body) == 1
    assert body[0]["id"] == 77
    assert body[0]["role"] == "editor"
    assert body[0]["owner_name"] == "Alice Owner"
    assert body[0]["owner_email"] == "alice@example.com"
    assert body[0]["file_count"] == 2
    assert body[0]["language"] == "python"


def test_list_shared_projects_excludes_owned_and_aggregates_metadata() -> None:
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)

    with Session(engine) as db:
        owner = User(name="Alice", email="alice@example.com")
        collab = User(name="Bob", email="bob@example.com")
        db.add_all([owner, collab])
        db.flush()

        owned_by_bob = Project(name="Bob Owned", description=None, owner_id=collab.id)
        shared_to_bob = Project(name="Alice Shared", description="Collab app", owner_id=owner.id)
        db.add_all([owned_by_bob, shared_to_bob])
        db.flush()

        db.add(ProjectMember(project_id=shared_to_bob.id, user_id=collab.id, role="viewer", invited_by=owner.id))
        db.add_all([
            File(name="main.py", file_path="main.py", language="python", content="print(1)", project_id=shared_to_bob.id),
            File(name="util.py", file_path="util.py", language="python", content="x=1", project_id=shared_to_bob.id),
            File(name="app.js", file_path="app.js", language="javascript", content="console.log(1)", project_id=shared_to_bob.id),
        ])
        db.commit()

        results = project_service.list_shared_projects(db, user_id=collab.id)
        assert len(results) == 1
        item = results[0]
        assert item["id"] == shared_to_bob.id
        assert item["name"] == "Alice Shared"
        assert item["role"] == "viewer"
        assert item["owner_id"] == owner.id
        assert item["owner_name"] == "Alice"
        assert item["owner_email"] == "alice@example.com"
        assert item["file_count"] == 3
        assert item["language"] == "python"
