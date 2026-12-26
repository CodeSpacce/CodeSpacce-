"""Tests for Stage A3.2.2 FastAPI dependency wiring in ``backend_contracts``."""

from __future__ import annotations

from collections.abc import Generator
from typing import Annotated

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, object_session

from app.database import Settings, get_db, get_settings
from app.integrations.backend_contracts import (
    UserDTO,
    WorkspaceStoreProtocol,
    get_authenticated_user,
    get_workspace_store,
)
from app.integrations.sqlalchemy_workspace_store import SQLAlchemyWorkspaceStore
from app.models.user import User
from tests.conftest import issue_auth_headers
from tests.d4_fixtures import InMemoryWorkspaceStore


def _build_wiring_test_app() -> FastAPI:
    test_app = FastAPI()

    @test_app.get("/probe")
    def _probe(
        db: Annotated[Session, Depends(get_db)],
        store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
        current_user: Annotated[User, Depends(get_authenticated_user)],
    ) -> dict[str, object]:
        assert isinstance(store, SQLAlchemyWorkspaceStore)
        assert store._db is db
        assert object_session(current_user) is db
        return {
            "user_id": current_user.id,
            "email": current_user.email,
            "same_session": store._db is db and object_session(current_user) is store._db,
            "store_type": type(store).__name__,
        }

    return test_app


def test_dependency_wiring_resolves_store_user_and_shared_session(
    workspace_db: Session,
    workspace_settings: Settings,
) -> None:
    test_app = _build_wiring_test_app()
    get_db_calls = 0

    def _override_get_db() -> Generator[Session, None, None]:
        nonlocal get_db_calls
        get_db_calls += 1
        yield workspace_db

    test_app.dependency_overrides[get_db] = _override_get_db
    test_app.dependency_overrides[get_settings] = lambda: workspace_settings

    user, headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="Wired User",
        email="wired-user@example.com",
        google_id="google-wired-1",
    )

    with TestClient(test_app) as client:
        res = client.get("/probe", headers=headers)

    assert res.status_code == 200
    assert res.json() == {
        "user_id": user.id,
        "email": user.email,
        "same_session": True,
        "store_type": "SQLAlchemyWorkspaceStore",
    }
    assert get_db_calls == 1


def test_get_authenticated_user_preserves_unauthenticated_errors(
    workspace_db: Session,
    workspace_settings: Settings,
) -> None:
    test_app = _build_wiring_test_app()
    test_app.dependency_overrides[get_db] = lambda: workspace_db
    test_app.dependency_overrides[get_settings] = lambda: workspace_settings

    with TestClient(test_app) as client:
        missing_res = client.get("/probe")
        invalid_res = client.get("/probe", headers={"Authorization": "Bearer not-a-jwt"})

    assert missing_res.status_code == 401
    assert missing_res.json() == {"detail": "Not authenticated."}
    assert missing_res.headers.get("www-authenticate") == "Bearer"
    assert invalid_res.status_code == 401


def test_dependency_overrides_remain_supported() -> None:
    test_app = FastAPI()
    mem_store = InMemoryWorkspaceStore(rbac_active=True)
    fake_user = UserDTO(id=42, name="Override User", email="override@example.com")

    @test_app.get("/override-probe")
    def _override_probe(
        store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
        current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    ) -> dict[str, object]:
        return {
            "is_in_memory": store is mem_store,
            "user_id": current_user.id,
        }

    test_app.dependency_overrides[get_workspace_store] = lambda: mem_store
    test_app.dependency_overrides[get_authenticated_user] = lambda: fake_user

    with TestClient(test_app) as client:
        res = client.get("/override-probe")

    assert res.status_code == 200
    assert res.json() == {"is_in_memory": True, "user_id": 42}
