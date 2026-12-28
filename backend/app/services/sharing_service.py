"""Project sharing, member invitations, hashed ShareLinks, and RBAC enforcement."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
import hashlib
import secrets

from app.integrations.backend_contracts import (
    ROLE_RANK,
    ProjectMemberDTO,
    ProjectRole,
    ShareLinkDTO,
    WorkspaceStoreProtocol,
)
from app.services.authorization_service import require_project_role
from app.services.d4_exceptions import (
    PermissionDeniedError,
    ResourceConflictError,
    ResourceNotFoundError,
    ValidationFailedError,
)


def hash_share_token(raw_token: str) -> str:
    """Hash an opaque share token with SHA-256 before persistence/lookup."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def _ensure_rbac_active(store: WorkspaceStoreProtocol) -> None:
    if not store.rbac_enabled():
        raise PermissionDeniedError(
            "Project sharing and RBAC require Developer 2 database migration approval."
        )


def _ensure_utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt


def invite_member(
    store: WorkspaceStoreProtocol,
    *,
    project_id: int,
    actor_user_id: int,
    target_email: str,
    role: ProjectRole,
) -> ProjectMemberDTO:
    """Owner-only invitation of an existing CodeSpacce user by email."""
    _ensure_rbac_active(store)
    project = require_project_role(
        store,
        project_id=project_id,
        user_id=actor_user_id,
        min_role=ProjectRole.OWNER,
    )
    if role == ProjectRole.OWNER:
        raise ValidationFailedError("Cannot assign OWNER role via invitation.")

    target_user = store.get_user_by_email(target_email)
    if target_user is None:
        raise ResourceNotFoundError("Invited user not found.")
    if target_user.id == project.owner_id:
        raise ResourceConflictError("Project owner already has full access.")

    with store.transaction():
        return store.upsert_member(
            project_id=project_id,
            user_id=target_user.id,
            role=role,
            invited_by=actor_user_id,
        )


def list_members_paginated(
    store: WorkspaceStoreProtocol,
    *,
    project_id: int,
    actor_user_id: int,
    limit: int | None = None,
    offset: int = 0,
) -> tuple[list[ProjectMemberDTO], int | None]:
    """List project collaborators with optional pagination (requires viewer+ role)."""
    _ensure_rbac_active(store)
    require_project_role(
        store,
        project_id=project_id,
        user_id=actor_user_id,
        min_role=ProjectRole.VIEWER,
    )
    paginated_fn = getattr(store, "list_members_paginated", None)
    if callable(paginated_fn):
        return paginated_fn(project_id, limit=limit, offset=offset)

    members = store.list_members(project_id)
    total = len(members) if limit is not None else None
    sliced = members[offset : offset + limit] if limit is not None else members[offset:]
    return sliced, total


def list_members(
    store: WorkspaceStoreProtocol,
    *,
    project_id: int,
    actor_user_id: int,
) -> list[ProjectMemberDTO]:
    """List project collaborators (requires viewer+ role)."""
    members, _ = list_members_paginated(
        store,
        project_id=project_id,
        actor_user_id=actor_user_id,
    )
    return members


def update_member_role(
    store: WorkspaceStoreProtocol,
    *,
    project_id: int,
    actor_user_id: int,
    target_user_id: int,
    new_role: ProjectRole,
) -> ProjectMemberDTO:
    """Owner-only role update (viewer <-> editor)."""
    _ensure_rbac_active(store)
    project = require_project_role(
        store,
        project_id=project_id,
        user_id=actor_user_id,
        min_role=ProjectRole.OWNER,
    )
    if target_user_id == project.owner_id:
        raise PermissionDeniedError("Cannot change the project owner's role.")
    if new_role == ProjectRole.OWNER:
        raise ValidationFailedError("Cannot escalate collaborator to OWNER.")

    existing = store.get_member(project_id, target_user_id)
    if existing is None:
        raise ResourceNotFoundError("Project member not found.")

    with store.transaction():
        return store.upsert_member(
            project_id=project_id,
            user_id=target_user_id,
            role=new_role,
            invited_by=actor_user_id,
        )


def remove_member(
    store: WorkspaceStoreProtocol,
    *,
    project_id: int,
    actor_user_id: int,
    target_user_id: int,
) -> None:
    """Owner-only collaborator removal."""
    _ensure_rbac_active(store)
    project = require_project_role(
        store,
        project_id=project_id,
        user_id=actor_user_id,
        min_role=ProjectRole.OWNER,
    )
    if target_user_id == project.owner_id:
        raise PermissionDeniedError("Cannot remove the project owner.")

    with store.transaction():
        removed = store.remove_member(project_id, target_user_id)
    if not removed:
        raise ResourceNotFoundError("Project member not found.")


def create_share_link(
    store: WorkspaceStoreProtocol,
    *,
    project_id: int,
    actor_user_id: int,
    permission: ProjectRole,
    expires_in_hours: int | None,
    single_use: bool = False,
) -> tuple[ShareLinkDTO, str]:
    """Create a cryptographically random share link storing only its SHA-256 hash."""
    _ensure_rbac_active(store)
    require_project_role(
        store,
        project_id=project_id,
        user_id=actor_user_id,
        min_role=ProjectRole.OWNER,
    )
    if permission not in {ProjectRole.VIEWER, ProjectRole.EDITOR}:
        raise ValidationFailedError("Share link permission must be 'viewer' or 'editor'.")

    raw_token = secrets.token_urlsafe(32)
    token_hash = hash_share_token(raw_token)
    expires_at = (
        datetime.now(UTC) + timedelta(hours=expires_in_hours)
        if expires_in_hours is not None
        else None
    )

    with store.transaction():
        link = store.create_share_link(
            project_id=project_id,
            token_hash=token_hash,
            permission=permission,
            expires_at=expires_at,
            created_by=actor_user_id,
            single_use=single_use,
        )
    return link, raw_token


def list_share_links(
    store: WorkspaceStoreProtocol,
    *,
    project_id: int,
    actor_user_id: int,
) -> list[ShareLinkDTO]:
    """Owner-only listing of project share links (never returns raw tokens)."""
    _ensure_rbac_active(store)
    require_project_role(
        store,
        project_id=project_id,
        user_id=actor_user_id,
        min_role=ProjectRole.OWNER,
    )
    return store.list_share_links(project_id)


def revoke_share_link(
    store: WorkspaceStoreProtocol,
    *,
    project_id: int,
    link_id: int,
    actor_user_id: int,
) -> ShareLinkDTO:
    """Owner-only revocation of an active share link."""
    _ensure_rbac_active(store)
    require_project_role(
        store,
        project_id=project_id,
        user_id=actor_user_id,
        min_role=ProjectRole.OWNER,
    )
    with store.transaction():
        link = store.revoke_share_link(project_id, link_id, datetime.now(UTC))
    if link is None:
        raise ResourceNotFoundError("Share link not found.")
    return link


def redeem_share_link(
    store: WorkspaceStoreProtocol,
    *,
    raw_token: str,
    user_id: int,
) -> tuple[int, ProjectRole, bool]:
    """Validate and redeem a share link for the authenticated user."""
    _ensure_rbac_active(store)
    token_hash = hash_share_token(raw_token.strip())
    link = store.get_share_link_by_hash(token_hash)
    if link is None:
        raise ResourceNotFoundError("Share link is invalid.")
    if link.revoked_at is not None:
        raise PermissionDeniedError("Share link has been revoked.")

    now = datetime.now(UTC)
    if link.expires_at is not None and _ensure_utc(link.expires_at) <= now:
        raise PermissionDeniedError("Share link has expired.")
    if link.single_use and link.redeemed_at is not None:
        raise PermissionDeniedError("Share link has already been used.")

    project = store.get_project(link.project_id)
    if project is None:
        raise ResourceNotFoundError("Shared project no longer exists.")

    if project.owner_id == user_id:
        return project.id, ProjectRole.OWNER, False

    with store.transaction():
        if link.single_use and not store.mark_share_link_redeemed(link.id, now):
            raise PermissionDeniedError("Share link has already been used.")

        existing = store.get_member(project.id, user_id)
        if existing is not None and ROLE_RANK[existing.role] >= ROLE_RANK[link.permission]:
            return project.id, existing.role, False

        member = store.upsert_member(
            project_id=project.id,
            user_id=user_id,
            role=link.permission,
            invited_by=link.created_by,
        )
    return project.id, member.role, True
