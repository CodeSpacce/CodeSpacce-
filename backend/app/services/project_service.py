from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.integrations.backend_contracts import ROLE_RANK, ProjectRole
from app.models.file import File
from app.models.project import Project
from app.models.project_member import ProjectMember
from app.models.user import User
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


def list_shared_projects(
    db: Session,
    *,
    user_id: int,
) -> list[dict[str, object]]:
    """Return projects shared with user_id via membership (excluding owned projects)."""
    stmt = (
        select(Project, ProjectMember.role, User.name, User.email)
        .join(ProjectMember, ProjectMember.project_id == Project.id)
        .join(User, User.id == Project.owner_id)
        .where(
            ProjectMember.user_id == user_id,
            Project.owner_id != user_id,
        )
        .order_by(Project.updated_at.desc(), Project.id.desc())
    )
    rows = db.execute(stmt).all()
    if not rows:
        return []

    project_ids = [project.id for project, _role, _oname, _oemail in rows]
    counts_by_project: dict[int, int] = {}
    lang_by_project: dict[int, str] = {}
    file_stats = db.execute(
        select(File.project_id, File.language, func.count(File.id))
        .where(File.project_id.in_(project_ids))
        .group_by(File.project_id, File.language)
        .order_by(func.count(File.id).desc())
    ).all()
    for pid, lang, cnt in file_stats:
        counts_by_project[pid] = counts_by_project.get(pid, 0) + int(cnt)
        if pid not in lang_by_project and lang:
            lang_by_project[pid] = lang

    items: list[dict[str, object]] = []
    for project, role, owner_name, owner_email in rows:
        items.append(
            {
                "id": project.id,
                "name": project.name,
                "description": project.description,
                "language": lang_by_project.get(project.id),
                "file_count": counts_by_project.get(project.id, 0),
                "owner_id": project.owner_id,
                "owner_name": owner_name,
                "owner_email": owner_email,
                "role": role,
                "created_at": project.created_at,
                "updated_at": project.updated_at,
            }
        )
    return items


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
