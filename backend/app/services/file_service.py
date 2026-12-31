from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, load_only

from app.database.config import Settings, get_settings
from app.integrations.backend_contracts import ProjectRole
from app.models.file import File
from app.schemas.file import FileCreate, FileMove, FileUpdate
from app.services.exceptions import (
    ResourceConflictError,
    ResourceNotFoundError,
    ValidationFailedError,
    handle_pg_integrity_error,
)
from app.services.file_security import (
    enforce_project_file_quota,
    validate_utf8_text_content,
)
from app.services.folder_service import build_folder_path, get_project_folder
from app.services.project_service import get_project_for_role


def _get_project_file(db: Session, *, project_id: int, file_id: int) -> File:
    file_obj = db.get(File, file_id)
    if file_obj is None or file_obj.project_id != project_id:
        raise ResourceNotFoundError("File not found in this project.")
    return file_obj


def _resolve_file_path(
    db: Session,
    *,
    project_id: int,
    folder_id: int | None,
    name: str,
) -> str:
    if folder_id is None:
        resolved = name
    else:
        folder = get_project_folder(db, project_id=project_id, folder_id=folder_id)
        folder_path = build_folder_path(db, project_id=project_id, folder=folder)
        resolved = f"{folder_path}/{name}"

    if len(resolved) > 1024:
        raise ValidationFailedError("File path must be 1024 characters or fewer.")
    return resolved


def create_file(
    db: Session,
    *,
    project_id: int,
    owner_id: int,
    data: FileCreate,
    settings: Settings | None = None,
) -> File:
    """Create a file inside an editor-accessible project and optional folder."""
    get_project_for_role(
        db,
        project_id=project_id,
        user_id=owner_id,
        min_role=ProjectRole.EDITOR,
        for_update=True,
    )
    cfg = settings or get_settings()
    validated_content = validate_utf8_text_content(
        data.content,
        max_bytes=cfg.max_file_content_bytes,
        label="File content",
    )
    existing_count = (
        db.scalar(select(func.count(File.id)).where(File.project_id == project_id)) or 0
    )
    enforce_project_file_quota(existing_count, 1, cfg.max_project_files)

    resolved_path = _resolve_file_path(
        db,
        project_id=project_id,
        folder_id=data.folder_id,
        name=data.name,
    )
    if data.file_path is not None and data.file_path != resolved_path:
        raise ValidationFailedError(
            f"file_path does not match target folder location (expected '{resolved_path}')."
        )

    file_obj = File(
        name=data.name,
        file_path=resolved_path,
        language=data.language,
        content=validated_content,
        project_id=project_id,
        folder_id=data.folder_id,
    )
    db.add(file_obj)
    try:
        db.flush()
        db.refresh(file_obj)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        handle_pg_integrity_error(
            exc,
            unique_message="A file already exists at this path in the project.",
            fk_message="Target folder or project not found.",
        )
    return file_obj


def list_project_files_paginated(
    db: Session,
    *,
    project_id: int,
    owner_id: int,
    limit: int | None = None,
    offset: int = 0,
) -> tuple[list[File], int | None]:
    """List files in a viewer-accessible project with optional SQL pagination."""
    get_project_for_role(
        db,
        project_id=project_id,
        user_id=owner_id,
        min_role=ProjectRole.VIEWER,
    )
    total: int | None = None
    if limit is not None:
        total = (
            db.scalar(select(func.count(File.id)).where(File.project_id == project_id))
            or 0
        )

    stmt = (
        select(File)
        .options(
            load_only(
                File.id,
                File.name,
                File.file_path,
                File.language,
                File.project_id,
                File.folder_id,
                File.version,
                File.created_at,
                File.updated_at,
            )
        )
        .where(File.project_id == project_id)
        .order_by(File.file_path.asc(), File.id.asc())
    )
    if offset > 0:
        stmt = stmt.offset(offset)
    if limit is not None:
        stmt = stmt.limit(limit)

    return list(db.scalars(stmt).all()), total


def list_project_files(
    db: Session,
    *,
    project_id: int,
    owner_id: int,
) -> list[File]:
    """List all files within a viewer-accessible project ordered by file_path."""
    files, _ = list_project_files_paginated(
        db,
        project_id=project_id,
        owner_id=owner_id,
    )
    return files


def get_file_details(
    db: Session,
    *,
    project_id: int,
    file_id: int,
    owner_id: int,
) -> File:
    """Retrieve full details and content for a file in a viewer-accessible project."""
    get_project_for_role(
        db,
        project_id=project_id,
        user_id=owner_id,
        min_role=ProjectRole.VIEWER,
    )
    return _get_project_file(db, project_id=project_id, file_id=file_id)


def update_file(
    db: Session,
    *,
    project_id: int,
    file_id: int,
    owner_id: int,
    data: FileUpdate,
    settings: Settings | None = None,
) -> File:
    """Update a file atomically with optimistic version checking."""
    get_project_for_role(
        db,
        project_id=project_id,
        user_id=owner_id,
        min_role=ProjectRole.EDITOR,
        for_update=True,
    )
    cfg = settings or get_settings()
    file_obj = _get_project_file(db, project_id=project_id, file_id=file_id)

    values: dict[str, Any] = {}
    if data.name is not None and file_obj.name != data.name:
        values["name"] = data.name
        values["file_path"] = _resolve_file_path(
            db,
            project_id=project_id,
            folder_id=file_obj.folder_id,
            name=data.name,
        )

    if data.language is not None and file_obj.language != data.language:
        values["language"] = data.language

    if "content" in data.model_fields_set:
        validated_content = validate_utf8_text_content(
            data.content,
            max_bytes=cfg.max_file_content_bytes,
            label="File content",
        )
        if file_obj.content != validated_content:
            values["content"] = validated_content

    if not values:
        if file_obj.version != data.expected_version:
            raise ResourceConflictError(
                "File was modified concurrently.",
                details={
                    "file_id": file_obj.id,
                    "expected_version": data.expected_version,
                    "current_version": file_obj.version,
                    "current_updated_at": file_obj.updated_at.isoformat(),
                },
            )
        return file_obj

    values["version"] = File.version + 1
    values["updated_at"] = func.now()

    stmt = (
        update(File)
        .where(
            File.id == file_id,
            File.project_id == project_id,
            File.version == data.expected_version,
        )
        .values(**values)
        .returning(File)
    )
    try:
        updated = db.scalars(
            stmt,
            execution_options={"populate_existing": True},
        ).first()
        if updated is None:
            current = db.get(File, file_id, populate_existing=True)
            if current is None or current.project_id != project_id:
                raise ResourceNotFoundError("File not found in this project.")
            raise ResourceConflictError(
                "File was modified concurrently.",
                details={
                    "file_id": current.id,
                    "expected_version": data.expected_version,
                    "current_version": current.version,
                    "current_updated_at": current.updated_at.isoformat(),
                },
            )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        handle_pg_integrity_error(
            exc,
            unique_message="A file already exists at this path in the project.",
            fk_message="Target folder or project not found.",
        )
    # UPDATE ... RETURNING(File) already populated ``updated`` within the locked
    # transaction; refreshing post-commit races with concurrent deletes.
    return updated


def move_file(
    db: Session,
    *,
    project_id: int,
    file_id: int,
    owner_id: int,
    data: FileMove,
) -> File:
    """Move a file to another folder within the same project or to project root."""
    get_project_for_role(
        db,
        project_id=project_id,
        user_id=owner_id,
        min_role=ProjectRole.EDITOR,
        for_update=True,
    )
    file_obj = _get_project_file(db, project_id=project_id, file_id=file_id)

    if file_obj.folder_id == data.folder_id:
        return file_obj

    new_path = _resolve_file_path(
        db,
        project_id=project_id,
        folder_id=data.folder_id,
        name=file_obj.name,
    )
    file_obj.folder_id = data.folder_id
    file_obj.file_path = new_path
    file_obj.version = (file_obj.version or 1) + 1

    try:
        db.flush()
        db.refresh(file_obj)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        handle_pg_integrity_error(
            exc,
            unique_message="A file with this name already exists in the destination folder.",
            fk_message="Destination folder or project not found.",
        )
    return file_obj


def delete_file(
    db: Session,
    *,
    project_id: int,
    file_id: int,
    owner_id: int,
) -> None:
    """Delete a file from an editor-accessible project."""
    get_project_for_role(
        db,
        project_id=project_id,
        user_id=owner_id,
        min_role=ProjectRole.EDITOR,
        for_update=True,
    )
    file_obj = _get_project_file(db, project_id=project_id, file_id=file_id)
    db.delete(file_obj)
    db.commit()
