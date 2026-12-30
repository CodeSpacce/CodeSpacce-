"""Typed integration contracts and dependency hooks for Developer 4 modules.

These dataclasses and ``Protocol`` interfaces mirror ``origin/Backend``'s
verified SQLAlchemy models (``User``, ``Project``, ``Folder``, ``File``) and
planned Developer 4 extensions (``ProjectMember``, ``ShareLink``,
``GitHubConnection``, ``RepositoryLink``) without duplicating ORM models.
"""

from __future__ import annotations

from contextlib import AbstractContextManager
from dataclasses import dataclass, field
from datetime import datetime
from enum import StrEnum
from typing import Annotated, Any, Protocol

from fastapi import Depends
from sqlalchemy.orm import Session

from app.database.config import Settings, get_settings
from app.database.session import get_db
from app.models.user import User
from app.routes.auth import get_current_user


class ProjectRole(StrEnum):
    """Project authorization roles ordered by privilege."""

    VIEWER = "viewer"
    EDITOR = "editor"
    OWNER = "owner"


ROLE_RANK: dict[ProjectRole, int] = {
    ProjectRole.VIEWER: 1,
    ProjectRole.EDITOR: 2,
    ProjectRole.OWNER: 3,
}


@dataclass(slots=True)
class UserDTO:
    id: int
    name: str
    email: str


@dataclass(slots=True)
class ProjectDTO:
    id: int
    name: str
    description: str | None
    owner_id: int
    created_at: datetime
    updated_at: datetime


@dataclass(slots=True)
class FolderDTO:
    id: int
    name: str
    project_id: int
    parent_folder_id: int | None
    created_at: datetime
    updated_at: datetime


@dataclass(slots=True)
class FileDTO:
    id: int
    name: str
    file_path: str
    language: str
    content: str | None
    project_id: int
    folder_id: int | None
    created_at: datetime
    updated_at: datetime
    version: int = 1


@dataclass(slots=True)
class ProjectMemberDTO:
    id: int
    project_id: int
    user_id: int
    role: ProjectRole
    invited_by: int | None
    created_at: datetime
    user_email: str | None = None
    user_name: str | None = None


@dataclass(slots=True)
class ShareLinkDTO:
    id: int
    project_id: int
    token_hash: str
    permission: ProjectRole
    expires_at: datetime | None
    revoked_at: datetime | None
    created_by: int
    created_at: datetime
    single_use: bool = False
    redeemed_at: datetime | None = None


@dataclass(slots=True)
class GitHubOAuthTransactionDTO:
    jti: str
    user_id: int
    state_hash: str
    code_verifier: str
    code_challenge: str
    redirect_uri: str
    redirect_to: str
    expires_at: datetime
    created_at: datetime
    consumed_at: datetime | None = None

    def __repr__(self) -> str:
        return (
            f"GitHubOAuthTransactionDTO(jti={self.jti!r}, user_id={self.user_id!r}, "
            f"code_verifier='[REDACTED]', consumed_at={self.consumed_at!r})"
        )


@dataclass(slots=True)
class GitHubConnectionDTO:
    id: int
    user_id: int
    github_user_id: int
    github_login: str
    access_token_encrypted: str
    scopes: list[str]
    connected_at: datetime
    updated_at: datetime
    refresh_token_encrypted: str | None = None
    token_expires_at: datetime | None = None

    def __repr__(self) -> str:
        return (
            f"GitHubConnectionDTO(id={self.id!r}, user_id={self.user_id!r}, "
            f"github_login={self.github_login!r}, access_token_encrypted='[REDACTED]')"
        )


@dataclass(slots=True)
class RepositoryLinkDTO:
    id: int
    project_id: int
    github_connection_id: int | None
    repository_id: int
    repository_full_name: str
    default_branch: str
    selected_branch: str
    last_synced_sha: str | None
    sync_metadata: dict[str, Any] = field(default_factory=dict)
    created_at: datetime | None = None
    updated_at: datetime | None = None


class WorkspaceStoreProtocol(Protocol):
    """Persistence boundary implemented once origin/Backend is integrated."""

    def transaction(self) -> AbstractContextManager[None]: ...

    # User & Project
    def get_user(self, user_id: int) -> UserDTO | None: ...
    def get_user_by_email(self, email: str) -> UserDTO | None: ...
    def get_project(self, project_id: int) -> ProjectDTO | None: ...
    def create_project(self, *, name: str, description: str | None, owner_id: int) -> ProjectDTO: ...

    # Folders & Files
    def list_folders(self, project_id: int) -> list[FolderDTO]: ...
    def get_folder(self, project_id: int, folder_id: int) -> FolderDTO | None: ...
    def create_folder(self, *, project_id: int, name: str, parent_folder_id: int | None) -> FolderDTO: ...
    def delete_folder(self, project_id: int, folder_id: int) -> None: ...

    def list_files(self, project_id: int) -> list[FileDTO]: ...
    def load_export_files(
        self,
        project_id: int,
        *,
        max_files: int,
        max_bytes: int,
        folder_ids: set[int] | None = None,
    ) -> list[FileDTO]: ...
    def get_file(self, project_id: int, file_id: int) -> FileDTO | None: ...
    def get_file_by_path(self, project_id: int, file_path: str) -> FileDTO | None: ...
    def create_file(
        self,
        *,
        project_id: int,
        folder_id: int | None,
        name: str,
        file_path: str,
        language: str,
        content: str | None,
    ) -> FileDTO: ...
    def update_file(
        self,
        *,
        project_id: int,
        file_id: int,
        name: str | None = None,
        file_path: str | None = None,
        language: str | None = None,
        content: str | None = None,
        update_content: bool = False,
        expected_version: int | None = None,
        expected_updated_at: datetime | None = None,
    ) -> FileDTO: ...
    def delete_file(self, project_id: int, file_id: int) -> None: ...

    # RBAC & Sharing (gated until Dev 2 migration approval)
    def rbac_enabled(self) -> bool: ...
    def get_member(self, project_id: int, user_id: int) -> ProjectMemberDTO | None: ...
    def list_members(self, project_id: int) -> list[ProjectMemberDTO]: ...
    def upsert_member(
        self,
        *,
        project_id: int,
        user_id: int,
        role: ProjectRole,
        invited_by: int | None,
    ) -> ProjectMemberDTO: ...
    def remove_member(self, project_id: int, user_id: int) -> bool: ...
    def create_share_link(
        self,
        *,
        project_id: int,
        token_hash: str,
        permission: ProjectRole,
        expires_at: datetime | None,
        created_by: int,
        single_use: bool = False,
    ) -> ShareLinkDTO: ...
    def list_share_links(self, project_id: int) -> list[ShareLinkDTO]: ...
    def get_share_link_by_id(self, project_id: int, link_id: int) -> ShareLinkDTO | None: ...
    def get_share_link_by_hash(self, token_hash: str) -> ShareLinkDTO | None: ...
    def revoke_share_link(self, project_id: int, link_id: int, revoked_at: datetime) -> ShareLinkDTO | None: ...
    def mark_share_link_redeemed(self, link_id: int, redeemed_at: datetime) -> bool: ...

    # GitHub OAuth Transactions & Connections & Repository Links
    def create_github_oauth_transaction(
        self,
        *,
        jti: str,
        user_id: int,
        state_hash: str,
        code_verifier: str,
        code_challenge: str,
        redirect_uri: str,
        redirect_to: str,
        expires_at: datetime,
    ) -> GitHubOAuthTransactionDTO: ...
    def get_github_oauth_transaction(self, jti: str) -> GitHubOAuthTransactionDTO | None: ...
    def mark_github_oauth_transaction_consumed(self, jti: str, *, consumed_at: datetime) -> bool: ...
    def get_github_connection(self, user_id: int) -> GitHubConnectionDTO | None: ...
    def upsert_github_connection(
        self,
        *,
        user_id: int,
        github_user_id: int,
        github_login: str,
        access_token_encrypted: str,
        scopes: list[str],
        refresh_token_encrypted: str | None = None,
        token_expires_at: datetime | None = None,
    ) -> GitHubConnectionDTO: ...
    def delete_github_connection(self, user_id: int) -> bool: ...
    def get_repository_link(self, project_id: int) -> RepositoryLinkDTO | None: ...
    def upsert_repository_link(
        self,
        *,
        project_id: int,
        github_connection_id: int | None,
        repository_id: int,
        repository_full_name: str,
        default_branch: str,
        selected_branch: str,
        last_synced_sha: str | None,
        sync_metadata: dict[str, Any] | None = None,
    ) -> RepositoryLinkDTO: ...


# Backward-compatible aliases pointing to the unified Settings source of truth.
Developer4Settings = Settings
get_d4_settings = get_settings


def get_workspace_store(
    db: Annotated[Session, Depends(get_db)],
) -> WorkspaceStoreProtocol:
    """FastAPI dependency returning a request-scoped ``SQLAlchemyWorkspaceStore``."""
    from app.integrations.sqlalchemy_workspace_store import SQLAlchemyWorkspaceStore

    return SQLAlchemyWorkspaceStore(db)


def get_authenticated_user(
    current_user: Annotated[User, Depends(get_current_user)],
) -> User:
    """FastAPI dependency delegating to Developer 2's ``get_current_user``."""
    return current_user
