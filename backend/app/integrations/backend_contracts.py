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
from pathlib import Path
from typing import Any, Literal, Protocol
from urllib.parse import urlparse

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]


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
    def mark_share_link_redeemed(self, link_id: int, redeemed_at: datetime) -> None: ...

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


class Developer4Settings(BaseSettings):
    """Developer 4 configuration settings aligned with backend/.env and Settings."""

    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # File & Export limits
    max_file_content_bytes: int = Field(default=1_048_576, ge=1024)  # 1 MiB
    max_folder_depth: int = Field(default=20, ge=1, le=100)
    max_project_files: int = Field(default=500, ge=1)
    max_export_archive_bytes: int = Field(default=26_214_400, ge=1024)  # 25 MiB
    max_export_file_count: int = Field(default=1000, ge=1)
    export_spool_threshold_bytes: int = Field(default=5_242_880, ge=65536)  # 5 MiB

    # GitHub OAuth & API settings
    github_client_id: str | None = None
    github_client_secret: str | None = None
    github_redirect_uri: str = "http://localhost:8000/github/callback"
    github_oauth_scopes: str = "read:user repo"
    github_token_encryption_key: str | None = None
    github_api_base_url: str = "https://api.github.com"
    github_oauth_base_url: str = "https://github.com"
    github_api_timeout_seconds: float = Field(default=15.0, gt=0.5)
    github_max_retries: int = Field(default=2, ge=0, le=5)
    github_max_import_bytes: int = Field(default=15_728_640, ge=1024)  # 15 MiB
    github_max_import_files: int = Field(default=300, ge=1)

    # State signing & redirect allowlist
    jwt_secret_key: str | None = None
    jwt_algorithm: str = "HS256"
    frontend_url: str = "http://localhost:5173"
    github_oauth_state_cookie_name: str = "github_oauth_state"
    github_oauth_state_expire_minutes: int = Field(default=10, ge=1, le=60)
    cookie_secure: bool = False
    cookie_samesite: Literal["lax", "strict", "none"] = "lax"
    cookie_domain: str | None = None

    @model_validator(mode="after")
    def validate_cookie_security(self) -> "Developer4Settings":
        """Reject insecure SameSite=None cookie configuration."""
        if self.cookie_samesite == "none" and not self.cookie_secure:
            raise ValueError(
                "COOKIE_SECURE must be true when COOKIE_SAMESITE is set to 'none'."
            )
        return self

    @classmethod
    def from_app_settings(cls, settings: Any) -> "Developer4Settings":
        """Build Developer4Settings from an existing backend Settings instance."""
        field_names = (
            "github_client_id",
            "github_client_secret",
            "github_redirect_uri",
            "github_oauth_scopes",
            "github_token_encryption_key",
            "github_api_base_url",
            "github_oauth_base_url",
            "github_api_timeout_seconds",
            "github_max_retries",
            "jwt_secret_key",
            "jwt_algorithm",
            "frontend_url",
            "github_oauth_state_cookie_name",
            "github_oauth_state_expire_minutes",
            "cookie_secure",
            "cookie_samesite",
            "cookie_domain",
        )
        overrides = {
            name: getattr(settings, name)
            for name in field_names
            if hasattr(settings, name)
        }
        return cls(_env_file=None, **overrides)

    def require_github_oauth(self) -> tuple[str, str, str]:
        client_id = (self.github_client_id or "").strip()
        client_secret = (self.github_client_secret or "").strip()
        redirect_uri = (self.github_redirect_uri or "").strip()
        if not client_id or not client_secret:
            raise ValueError(
                "GitHub OAuth credentials are not configured "
                "(set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET)."
            )
        parsed = urlparse(redirect_uri)
        if parsed.scheme.lower() not in {"http", "https"} or not parsed.netloc or parsed.fragment:
            raise ValueError(
                "GITHUB_REDIRECT_URI must be a valid HTTP/HTTPS URL without a fragment."
            )
        return client_id, client_secret, redirect_uri

    def require_jwt_secret(self) -> str:
        if not self.jwt_secret_key or len(self.jwt_secret_key.strip()) < 32:
            raise ValueError("JWT_SECRET_KEY must be configured with at least 32 characters.")
        return self.jwt_secret_key


def get_workspace_store() -> WorkspaceStoreProtocol:
    """FastAPI dependency placeholder overridden by integrated DB store or test fixture."""
    raise RuntimeError(
        "WorkspaceStore dependency is not wired: merge origin/Backend and bind SQLAlchemy store."
    )


def get_authenticated_user() -> UserDTO:
    """FastAPI dependency placeholder overridden by origin/Backend get_current_user."""
    raise RuntimeError(
        "Authentication dependency is not wired: merge origin/Backend and bind get_current_user."
    )


def get_d4_settings() -> Developer4Settings:
    """FastAPI dependency returning Developer 4 settings."""
    return Developer4Settings()
