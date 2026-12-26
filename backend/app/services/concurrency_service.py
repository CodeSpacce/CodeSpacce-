"""Optimistic concurrency protection for collaborative file updates."""

from __future__ import annotations

from app.database.config import Settings
from app.integrations.backend_contracts import (
    FileDTO,
    ProjectRole,
    WorkspaceStoreProtocol,
)
from app.schemas.concurrency import OptimisticFileUpdateRequest
from app.services.authorization_service import require_project_role
from app.services.d4_exceptions import ResourceNotFoundError
from app.services.file_security import (
    build_folder_path_map,
    validate_entry_name,
    validate_utf8_text_content,
)


def update_file_with_concurrency(
    store: WorkspaceStoreProtocol,
    *,
    project_id: int,
    file_id: int,
    user_id: int,
    payload: OptimisticFileUpdateRequest,
    settings: Settings,
) -> FileDTO:
    """Update a file atomically while verifying editor+ role and expected version."""
    require_project_role(
        store,
        project_id=project_id,
        user_id=user_id,
        min_role=ProjectRole.EDITOR,
    )
    existing = store.get_file(project_id, file_id)
    if existing is None:
        raise ResourceNotFoundError("File not found in this project.")

    new_name: str | None = None
    new_path: str | None = None
    if payload.name is not None and payload.name != existing.name:
        new_name = validate_entry_name(payload.name, "File name")
        if existing.folder_id is None:
            new_path = new_name
        else:
            folder_map = build_folder_path_map(store.list_folders(project_id))
            new_path = f"{folder_map[existing.folder_id]}/{new_name}"

    update_content = "content" in payload.model_fields_set
    validated_content: str | None = None
    if update_content:
        validated_content = validate_utf8_text_content(
            payload.content,
            max_bytes=settings.max_file_content_bytes,
            label="File content",
        )

    with store.transaction():
        return store.update_file(
            project_id=project_id,
            file_id=file_id,
            name=new_name,
            file_path=new_path,
            language=payload.language.strip() if payload.language is not None else None,
            content=validated_content,
            update_content=update_content,
            expected_version=payload.expected_version,
            expected_updated_at=payload.expected_updated_at,
        )
