"""Tests for optimistic concurrency protection on collaborative file edits."""

from __future__ import annotations

import pytest

from app.integrations.backend_contracts import ProjectRole
from app.schemas.concurrency import OptimisticFileUpdateRequest
from app.services.concurrency_service import update_file_with_concurrency
from app.services.d4_exceptions import PermissionDeniedError, ResourceConflictError
from tests.d4_fixtures import InMemoryWorkspaceStore, make_test_settings


def test_optimistic_concurrency_detects_stale_version_and_timestamp() -> None:
    store = InMemoryWorkspaceStore(rbac_active=True)
    owner = store.seed_user(name="Owner", email="owner@example.com")
    editor = store.seed_user(name="Editor", email="editor@example.com")
    viewer = store.seed_user(name="Viewer", email="viewer@example.com")
    project = store.create_project(name="Conc", description=None, owner_id=owner.id)
    store.upsert_member(project_id=project.id, user_id=editor.id, role=ProjectRole.EDITOR, invited_by=owner.id)
    store.upsert_member(project_id=project.id, user_id=viewer.id, role=ProjectRole.VIEWER, invited_by=owner.id)

    file_obj = store.create_file(
        project_id=project.id,
        folder_id=None,
        name="main.py",
        file_path="main.py",
        language="python",
        content="v = 1\n",
    )
    settings = make_test_settings()
    initial_version = file_obj.version
    initial_ts = file_obj.updated_at

    # Viewer cannot edit
    with pytest.raises(PermissionDeniedError):
        update_file_with_concurrency(
            store,
            project_id=project.id,
            file_id=file_obj.id,
            user_id=viewer.id,
            payload=OptimisticFileUpdateRequest(content="hack", expected_version=initial_version),
            settings=settings,
        )

    # Client 1 (owner) saves with version 1 -> succeeds, advances to version 2
    updated = update_file_with_concurrency(
        store,
        project_id=project.id,
        file_id=file_obj.id,
        user_id=owner.id,
        payload=OptimisticFileUpdateRequest(content="v = 2\n", expected_version=initial_version),
        settings=settings,
    )
    assert updated.version == 2
    assert updated.content == "v = 2\n"

    # Client 2 (editor) submits stale version 1 -> 409 Conflict, content preserved
    with pytest.raises(ResourceConflictError) as exc_info:
        update_file_with_concurrency(
            store,
            project_id=project.id,
            file_id=file_obj.id,
            user_id=editor.id,
            payload=OptimisticFileUpdateRequest(content="v = 3\n", expected_version=initial_version),
            settings=settings,
        )
    assert exc_info.value.details["current_version"] == 2
    assert store.get_file(project.id, file_obj.id).content == "v = 2\n"

    # Client 2 retries with stale timestamp -> 409 Conflict
    with pytest.raises(ResourceConflictError):
        update_file_with_concurrency(
            store,
            project_id=project.id,
            file_id=file_obj.id,
            user_id=editor.id,
            payload=OptimisticFileUpdateRequest(content="v = 3\n", expected_updated_at=initial_ts),
            settings=settings,
        )

    # Client 2 retries with current version 2 -> succeeds
    updated2 = update_file_with_concurrency(
        store,
        project_id=project.id,
        file_id=file_obj.id,
        user_id=editor.id,
        payload=OptimisticFileUpdateRequest(content="v = 3\n", expected_version=2),
        settings=settings,
    )
    assert updated2.version == 3
    assert updated2.content == "v = 3\n"
