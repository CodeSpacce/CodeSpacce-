"""Role-based project authorization helpers for Developer 4.

When ``store.rbac_enabled()`` is ``False`` (the default prior to Developer 2's
``ProjectMember`` / ``ShareLink`` migration), every operation strictly enforces
owner-only access (``project.owner_id == user_id``) matching ``origin/Backend``'s
``get_owned_project`` behavior.
"""

from __future__ import annotations

from app.integrations.backend_contracts import (
    ROLE_RANK,
    ProjectDTO,
    ProjectRole,
    WorkspaceStoreProtocol,
)
from app.services.d4_exceptions import PermissionDeniedError, ResourceNotFoundError


def resolve_user_project_role(
    store: WorkspaceStoreProtocol,
    *,
    project_id: int,
    user_id: int,
) -> tuple[ProjectDTO, ProjectRole | None]:
    """Return ``(project, effective_role)`` or raise ``ResourceNotFoundError``."""
    project = store.get_project(project_id)
    if project is None:
        raise ResourceNotFoundError("Project not found.")

    if project.owner_id == user_id:
        return project, ProjectRole.OWNER

    if not store.rbac_enabled():
        return project, None

    member = store.get_member(project_id, user_id)
    if member is None:
        return project, None
    return project, member.role


def get_project_with_role(
    store: WorkspaceStoreProtocol,
    *,
    project_id: int,
    user_id: int,
    min_role: ProjectRole = ProjectRole.VIEWER,
) -> tuple[ProjectDTO, ProjectRole]:
    """Verify the user has at least ``min_role`` on ``project_id``."""
    project, role = resolve_user_project_role(
        store,
        project_id=project_id,
        user_id=user_id,
    )
    if role is None or ROLE_RANK[role] < ROLE_RANK[min_role]:
        raise PermissionDeniedError("You do not have permission to access this project.")
    return project, role


def require_project_role(
    store: WorkspaceStoreProtocol,
    *,
    project_id: int,
    user_id: int,
    min_role: ProjectRole,
) -> ProjectDTO:
    """Enforce ``min_role`` and return the authorized ``ProjectDTO``."""
    project, _role = get_project_with_role(
        store,
        project_id=project_id,
        user_id=user_id,
        min_role=min_role,
    )
    return project


def can_read_project(
    store: WorkspaceStoreProtocol,
    *,
    project_id: int,
    user_id: int,
) -> bool:
    """Return ``True`` if user has viewer, editor, or owner access."""
    try:
        get_project_with_role(
            store,
            project_id=project_id,
            user_id=user_id,
            min_role=ProjectRole.VIEWER,
        )
        return True
    except (ResourceNotFoundError, PermissionDeniedError):
        return False


def can_edit_project(
    store: WorkspaceStoreProtocol,
    *,
    project_id: int,
    user_id: int,
) -> bool:
    """Return ``True`` if user has editor or owner access."""
    try:
        get_project_with_role(
            store,
            project_id=project_id,
            user_id=user_id,
            min_role=ProjectRole.EDITOR,
        )
        return True
    except (ResourceNotFoundError, PermissionDeniedError):
        return False


def can_manage_members(
    store: WorkspaceStoreProtocol,
    *,
    project_id: int,
    user_id: int,
) -> bool:
    """Return ``True`` only if user is the project owner."""
    try:
        get_project_with_role(
            store,
            project_id=project_id,
            user_id=user_id,
            min_role=ProjectRole.OWNER,
        )
        return True
    except (ResourceNotFoundError, PermissionDeniedError):
        return False
