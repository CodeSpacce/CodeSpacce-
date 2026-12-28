from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.integrations.backend_contracts import ProjectRole
from app.models.file import File
from app.models.folder import Folder
from app.schemas.folder import FolderCreate, FolderUpdate
from app.services.exceptions import (
    ResourceNotFoundError,
    ValidationFailedError,
    handle_pg_integrity_error,
)
from app.services.project_service import get_project_for_role


def get_project_folder(db: Session, *, project_id: int, folder_id: int) -> Folder:
    """Fetch a folder and confirm it belongs to the specified project."""
    folder = db.get(Folder, folder_id)
    if folder is None or folder.project_id != project_id:
        raise ResourceNotFoundError("Folder not found in this project.")
    return folder


def build_folder_path(
    db: Session,
    *,
    project_id: int,
    folder: Folder,
) -> str:
    """Resolve the POSIX relative path for a folder inside its project."""
    segments: list[str] = []
    visited: set[int] = set()
    current: Folder | None = folder

    while current is not None:
        if current.id in visited:
            raise ValidationFailedError("Invalid circular folder hierarchy detected.")
        visited.add(current.id)
        segments.append(current.name)
        if current.parent_folder_id is None:
            current = None
        else:
            current = get_project_folder(
                db,
                project_id=project_id,
                folder_id=current.parent_folder_id,
            )

    segments.reverse()
    return "/".join(segments)


def _sync_descendant_file_paths(
    db: Session,
    *,
    project_id: int,
    root_folder_id: int,
) -> None:
    """Recompute file_path for all files inside root_folder_id and its subfolders."""
    folders = list(
        db.scalars(select(Folder).where(Folder.project_id == project_id)).all()
    )
    folder_by_id = {f.id: f for f in folders}

    children_by_parent: dict[int | None, list[int]] = {}
    for f in folders:
        children_by_parent.setdefault(f.parent_folder_id, []).append(f.id)

    subtree_ids: set[int] = set()
    stack = [root_folder_id]
    while stack:
        current_id = stack.pop()
        if current_id in subtree_ids:
            continue
        subtree_ids.add(current_id)
        stack.extend(children_by_parent.get(current_id, []))

    path_cache: dict[int, str] = {}

    def resolve_path(fid: int) -> str:
        if fid in path_cache:
            return path_cache[fid]
        folder = folder_by_id[fid]
        if folder.parent_folder_id is None:
            path = folder.name
        else:
            path = f"{resolve_path(folder.parent_folder_id)}/{folder.name}"
        path_cache[fid] = path
        return path

    files = list(
        db.scalars(
            select(File).where(
                File.project_id == project_id,
                File.folder_id.in_(subtree_ids),
            )
        ).all()
    )
    for file_obj in files:
        if file_obj.folder_id is not None:
            new_path = f"{resolve_path(file_obj.folder_id)}/{file_obj.name}"
            if len(new_path) > 1024:
                raise ValidationFailedError(
                    "Updated folder hierarchy produces a file path exceeding 1024 characters."
                )
            file_obj.file_path = new_path


def create_folder(
    db: Session,
    *,
    project_id: int,
    owner_id: int,
    data: FolderCreate,
) -> Folder:
    """Create a folder (optionally nested) inside an editor-accessible project."""
    get_project_for_role(
        db,
        project_id=project_id,
        user_id=owner_id,
        min_role=ProjectRole.EDITOR,
        for_update=True,
    )
    if data.parent_folder_id is not None:
        get_project_folder(db, project_id=project_id, folder_id=data.parent_folder_id)

    folder = Folder(
        name=data.name,
        project_id=project_id,
        parent_folder_id=data.parent_folder_id,
    )
    db.add(folder)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        handle_pg_integrity_error(
            exc,
            unique_message="A folder with this name already exists in this location.",
            fk_message="Parent folder or project not found.",
        )
    db.refresh(folder)
    return folder


def list_project_folders_paginated(
    db: Session,
    *,
    project_id: int,
    owner_id: int,
    limit: int | None = None,
    offset: int = 0,
) -> tuple[list[Folder], int | None]:
    """List folders in a viewer-accessible project with optional SQL pagination."""
    get_project_for_role(
        db,
        project_id=project_id,
        user_id=owner_id,
        min_role=ProjectRole.VIEWER,
    )
    total: int | None = None
    if limit is not None:
        total = (
            db.scalar(select(func.count(Folder.id)).where(Folder.project_id == project_id))
            or 0
        )

    stmt = (
        select(Folder)
        .where(Folder.project_id == project_id)
        .order_by(
            Folder.parent_folder_id.asc().nulls_first(),
            Folder.name.asc(),
            Folder.id.asc(),
        )
    )
    if offset > 0:
        stmt = stmt.offset(offset)
    if limit is not None:
        stmt = stmt.limit(limit)

    return list(db.scalars(stmt).all()), total


def list_project_folders(
    db: Session,
    *,
    project_id: int,
    owner_id: int,
) -> list[Folder]:
    """List all folders within a viewer-accessible project."""
    folders, _ = list_project_folders_paginated(
        db,
        project_id=project_id,
        owner_id=owner_id,
    )
    return folders


def get_folder_details(
    db: Session,
    *,
    project_id: int,
    folder_id: int,
    owner_id: int,
) -> Folder:
    """Retrieve details for a folder belonging to a viewer-accessible project."""
    get_project_for_role(
        db,
        project_id=project_id,
        user_id=owner_id,
        min_role=ProjectRole.VIEWER,
    )
    return get_project_folder(db, project_id=project_id, folder_id=folder_id)


def update_folder(
    db: Session,
    *,
    project_id: int,
    folder_id: int,
    owner_id: int,
    data: FolderUpdate,
) -> Folder:
    """Rename or reparent a folder while preventing cycles and keeping file paths synced."""
    get_project_for_role(
        db,
        project_id=project_id,
        user_id=owner_id,
        min_role=ProjectRole.EDITOR,
        for_update=True,
    )
    folder = get_project_folder(db, project_id=project_id, folder_id=folder_id)
    changed = False

    if "parent_folder_id" in data.model_fields_set:
        new_parent_id = data.parent_folder_id
        if new_parent_id == folder.id:
            raise ValidationFailedError("A folder cannot be its own parent.")

        if new_parent_id is not None:
            ancestor: Folder | None = get_project_folder(
                db, project_id=project_id, folder_id=new_parent_id
            )
            visited: set[int] = set()
            while ancestor is not None:
                if ancestor.id == folder.id:
                    raise ValidationFailedError(
                        "Cannot move a folder into one of its own descendants."
                    )
                if ancestor.id in visited:
                    raise ValidationFailedError("Invalid circular folder hierarchy detected.")
                visited.add(ancestor.id)
                ancestor = (
                    get_project_folder(
                        db, project_id=project_id, folder_id=ancestor.parent_folder_id
                    )
                    if ancestor.parent_folder_id is not None
                    else None
                )

        if folder.parent_folder_id != new_parent_id:
            folder.parent_folder_id = new_parent_id
            changed = True

    if data.name is not None and folder.name != data.name:
        folder.name = data.name
        changed = True

    if not changed:
        return folder

    try:
        db.flush()
        _sync_descendant_file_paths(db, project_id=project_id, root_folder_id=folder.id)
        db.commit()
    except ValidationFailedError:
        db.rollback()
        raise
    except IntegrityError as exc:
        db.rollback()
        handle_pg_integrity_error(
            exc,
            unique_message="A folder with this name already exists in the target location.",
            fk_message="Target project or parent folder not found.",
        )
    db.refresh(folder)
    return folder


def delete_folder(
    db: Session,
    *,
    project_id: int,
    folder_id: int,
    owner_id: int,
) -> None:
    """Delete a folder and cascade to its nested subfolders and files."""
    get_project_for_role(
        db,
        project_id=project_id,
        user_id=owner_id,
        min_role=ProjectRole.EDITOR,
        for_update=True,
    )
    folder = get_project_folder(db, project_id=project_id, folder_id=folder_id)
    db.delete(folder)
    db.commit()
