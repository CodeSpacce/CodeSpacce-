from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_settings
from app.integrations.backend_contracts import ProjectRole
from app.models.file import File
from app.schemas.file import FileCreate, FileMove, FileUpdate
from app.services.exceptions import (
    ResourceConflictError,
    ResourceNotFoundError,
    ValidationFailedError,
    handle_pg_integrity_error,
)
from app.services.file_security import validate_utf8_text_content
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
) -> File:
    """Create a file inside an editor-accessible project and optional folder."""
    get_project_for_role(
        db,
        project_id=project_id,
        user_id=owner_id,
        min_role=ProjectRole.EDITOR,
        for_update=True,
    )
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

    validated_content = (
        validate_utf8_text_content(
            data.content,
            max_bytes=get_settings().max_file_content_bytes,
            label="File content",
        )
        if data.content is not None
        else None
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
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        handle_pg_integrity_error(
            exc,
            unique_message="A file already exists at this path in the project.",
            fk_message="Target folder or project not found.",
        )
    db.refresh(file_obj)
    return file_obj


def list_project_files(
    db: Session,
    *,
    project_id: int,
    owner_id: int,
) -> list[File]:
    """List all files within a viewer-accessible project ordered by file_path."""
    get_project_for_role(
        db,
        project_id=project_id,
        user_id=owner_id,
        min_role=ProjectRole.VIEWER,
    )
    stmt = (
        select(File)
        .where(File.project_id == project_id)
        .order_by(File.file_path.asc())
    )
    return list(db.scalars(stmt).all())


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
) -> File:
    """Update a file's name, language, and/or content."""
    get_project_for_role(
        db,
        project_id=project_id,
        user_id=owner_id,
        min_role=ProjectRole.EDITOR,
        for_update=True,
    )
    file_obj = _get_project_file(db, project_id=project_id, file_id=file_id)
    if data.expected_version is not None and file_obj.version != data.expected_version:
        raise ResourceConflictError(
            f"File '{file_obj.file_path}' was modified concurrently (version {file_obj.version} != expected {data.expected_version}).",
            details={
                "file_id": file_obj.id,
                "current_version": file_obj.version,
                "expected_version": data.expected_version,
            },
        )

    changed = False

    if data.name is not None and file_obj.name != data.name:
        file_obj.name = data.name
        file_obj.file_path = _resolve_file_path(
            db,
            project_id=project_id,
            folder_id=file_obj.folder_id,
            name=data.name,
        )
        changed = True

    if data.language is not None and file_obj.language != data.language:
        file_obj.language = data.language
        changed = True

    if "content" in data.model_fields_set:
        validated_content = (
            validate_utf8_text_content(
                data.content,
                max_bytes=get_settings().max_file_content_bytes,
                label="File content",
            )
            if data.content is not None
            else None
        )
        if file_obj.content != validated_content:
            file_obj.content = validated_content
            changed = True

    if not changed:
        return file_obj

    file_obj.version += 1

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        handle_pg_integrity_error(
            exc,
            unique_message="A file already exists at this path in the project.",
            fk_message="Target folder or project not found.",
        )
    db.refresh(file_obj)
    return file_obj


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

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        handle_pg_integrity_error(
            exc,
            unique_message="A file with this name already exists in the destination folder.",
            fk_message="Destination folder or project not found.",
        )
    db.refresh(file_obj)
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
