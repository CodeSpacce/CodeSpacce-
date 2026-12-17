from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.project import Project
from app.schemas.project import ProjectCreate, ProjectUpdate
from app.services.exceptions import PermissionDeniedError, ResourceNotFoundError


def get_owned_project(
    db: Session,
    *,
    project_id: int,
    user_id: int,
    for_update: bool = False,
) -> Project:
    """Fetch a project and verify that the authenticated user is its owner."""
    if for_update:
        project = db.scalar(
            select(Project).where(Project.id == project_id).with_for_update()
        )
    else:
        project = db.get(Project, project_id)

    if project is None:
        raise ResourceNotFoundError("Project not found.")
    if project.owner_id != user_id:
        raise PermissionDeniedError("You do not have permission to access this project.")
    return project


def create_project(db: Session, *, owner_id: int, data: ProjectCreate) -> Project:
    """Create and persist a new project owned by the given user."""
    project = Project(
        name=data.name,
        description=data.description,
        owner_id=owner_id,
    )
    db.add(project)
    db.commit()
    db.refresh(project)
    return project


def list_user_projects(db: Session, *, owner_id: int) -> list[Project]:
    """Return all projects owned by the authenticated user."""
    stmt = (
        select(Project)
        .where(Project.owner_id == owner_id)
        .order_by(Project.created_at.desc(), Project.id.desc())
    )
    return list(db.scalars(stmt).all())


def update_project(
    db: Session,
    *,
    project_id: int,
    owner_id: int,
    data: ProjectUpdate,
) -> Project:
    """Update a project's name and/or description after verifying ownership."""
    project = get_owned_project(
        db,
        project_id=project_id,
        user_id=owner_id,
        for_update=True,
    )
    changed = False

    if data.name is not None and project.name != data.name:
        project.name = data.name
        changed = True
    if "description" in data.model_fields_set and project.description != data.description:
        project.description = data.description
        changed = True

    if changed:
        db.commit()
        db.refresh(project)
    return project


def delete_project(db: Session, *, project_id: int, owner_id: int) -> None:
    """Delete a project owned by the authenticated user."""
    project = get_owned_project(
        db,
        project_id=project_id,
        user_id=owner_id,
        for_update=True,
    )
    db.delete(project)
    db.commit()
