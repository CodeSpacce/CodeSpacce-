from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.integrations.backend_contracts import ROLE_RANK, ProjectRole
from app.models.project import Project
from app.models.project_member import ProjectMember
from app.schemas.project import ProjectCreate, ProjectUpdate
from app.services.exceptions import PermissionDeniedError, ResourceNotFoundError


def get_project_for_role(
    db: Session,
    *,
    project_id: int,
    user_id: int,
    min_role: ProjectRole = ProjectRole.VIEWER,
    for_update: bool = False,
) -> Project:
    """Fetch a project and verify that the user holds at least ``min_role``."""
    if for_update:
        project = db.scalar(
            select(Project).where(Project.id == project_id).with_for_update()
        )
    else:
        project = db.get(Project, project_id)

    if project is None:
        raise ResourceNotFoundError("Project not found.")
    if project.owner_id == user_id:
        return project
    if min_role == ProjectRole.OWNER:
        raise PermissionDeniedError("You do not have permission to access this project.")

    member = db.scalar(
        select(ProjectMember).where(
            ProjectMember.project_id == project_id,
            ProjectMember.user_id == user_id,
        )
    )
    if member is None:
        raise PermissionDeniedError("You do not have permission to access this project.")

    try:
        member_role = ProjectRole(member.role)
    except ValueError as exc:
        raise PermissionDeniedError(
            "You do not have permission to access this project."
        ) from exc

    if ROLE_RANK[member_role] < ROLE_RANK[min_role]:
        raise PermissionDeniedError("You do not have permission to access this project.")
    return project


def get_owned_project(
    db: Session,
    *,
    project_id: int,
    user_id: int,
    for_update: bool = False,
) -> Project:
    """Fetch a project and verify that the authenticated user is its owner."""
    return get_project_for_role(
        db,
        project_id=project_id,
        user_id=user_id,
        min_role=ProjectRole.OWNER,
        for_update=for_update,
    )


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


def list_user_projects_paginated(
    db: Session,
    *,
    owner_id: int,
    limit: int | None = None,
    offset: int = 0,
    q: str | None = None,
) -> tuple[list[Project], int | None]:
    """Return projects accessible to the user with optional search and SQL pagination."""
    member_project_ids = select(ProjectMember.project_id).where(
        ProjectMember.user_id == owner_id
    )
    where_clause = or_(
        Project.owner_id == owner_id,
        Project.id.in_(member_project_ids),
    )
    cleaned_q = q.strip() if q else ""
    if cleaned_q:
        escaped_q = (
            cleaned_q.replace("\\", "\\\\")
            .replace("%", "\\%")
            .replace("_", "\\_")
        )
        pattern = f"%{escaped_q}%"
        where_clause = and_(
            where_clause,
            or_(
                Project.name.ilike(pattern, escape="\\"),
                Project.description.ilike(pattern, escape="\\"),
            ),
        )
    total: int | None = None
    if limit is not None:
        total = db.scalar(select(func.count(Project.id)).where(where_clause)) or 0

    stmt = (
        select(Project)
        .where(where_clause)
        .order_by(Project.created_at.desc(), Project.id.desc())
    )
    if offset > 0:
        stmt = stmt.offset(offset)
    if limit is not None:
        stmt = stmt.limit(limit)

    return list(db.scalars(stmt).all()), total


def list_user_projects(
    db: Session,
    *,
    owner_id: int,
    q: str | None = None,
) -> list[Project]:
    """Return all projects owned by or shared with the authenticated user."""
    projects, _ = list_user_projects_paginated(db, owner_id=owner_id, q=q)
    return projects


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
