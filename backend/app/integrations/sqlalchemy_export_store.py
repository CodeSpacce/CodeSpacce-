"""Read-only SQLAlchemy adapter exposing live Project/Folder/File records for ZIP exports."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime
from typing import Annotated, Any

from fastapi import Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.integrations.backend_contracts import (
    FileDTO,
    FolderDTO,
    GitHubConnectionDTO,
    GitHubOAuthTransactionDTO,
    ProjectDTO,
    ProjectMemberDTO,
    ProjectRole,
    RepositoryLinkDTO,
    ShareLinkDTO,
    UserDTO,
)
from app.models.file import File
from app.models.folder import Folder
from app.models.project import Project
from app.models.user import User
from app.routes.auth import get_current_user


def _to_project_dto(project: Project) -> ProjectDTO:
    return ProjectDTO(
        id=project.id,
        name=project.name,
        description=project.description,
        owner_id=project.owner_id,
        created_at=project.created_at,
        updated_at=project.updated_at,
    )


def _to_folder_dto(folder: Folder) -> FolderDTO:
    return FolderDTO(
        id=folder.id,
        name=folder.name,
        project_id=folder.project_id,
        parent_folder_id=folder.parent_folder_id,
        created_at=folder.created_at,
        updated_at=folder.updated_at,
    )


def _to_file_dto(file_obj: File) -> FileDTO:
    return FileDTO(
        id=file_obj.id,
        name=file_obj.name,
        file_path=file_obj.file_path,
        language=file_obj.language,
        content=file_obj.content,
        project_id=file_obj.project_id,
        folder_id=file_obj.folder_id,
        created_at=file_obj.created_at,
        updated_at=file_obj.updated_at,
    )


class SqlAlchemyExportStore:
    """Read-only SQLAlchemy WorkspaceStore adapter scoped strictly to authorized file/ZIP exports."""

    def __init__(self, db: Session) -> None:
        self._db = db

    @contextmanager
    def transaction(self) -> Iterator[None]:
        yield

    def rbac_enabled(self) -> bool:
        return False

    def get_user(self, user_id: int) -> UserDTO | None:
        user = self._db.get(User, user_id)
        if user is None:
            return None
        return UserDTO(id=user.id, name=user.name, email=user.email)

    def get_user_by_email(self, email: str) -> UserDTO | None:
        user = self._db.scalar(select(User).where(User.email == email))
        if user is None:
            return None
        return UserDTO(id=user.id, name=user.name, email=user.email)

    def get_project(self, project_id: int) -> ProjectDTO | None:
        project = self._db.get(Project, project_id)
        return _to_project_dto(project) if project is not None else None

    def list_folders(self, project_id: int) -> list[FolderDTO]:
        stmt = select(Folder).where(Folder.project_id == project_id).order_by(Folder.id.asc())
        return [_to_folder_dto(folder) for folder in self._db.scalars(stmt).all()]

    def get_folder(self, project_id: int, folder_id: int) -> FolderDTO | None:
        folder = self._db.get(Folder, folder_id)
        if folder is None or folder.project_id != project_id:
            return None
        return _to_folder_dto(folder)

    def list_files(self, project_id: int) -> list[FileDTO]:
        stmt = select(File).where(File.project_id == project_id).order_by(File.file_path.asc())
        return [_to_file_dto(file_obj) for file_obj in self._db.scalars(stmt).all()]

    def get_file(self, project_id: int, file_id: int) -> FileDTO | None:
        file_obj = self._db.get(File, file_id)
        if file_obj is None or file_obj.project_id != project_id:
            return None
        return _to_file_dto(file_obj)

    def get_file_by_path(self, project_id: int, file_path: str) -> FileDTO | None:
        stmt = select(File).where(File.project_id == project_id, File.file_path == file_path)
        file_obj = self._db.scalar(stmt)
        return _to_file_dto(file_obj) if file_obj is not None else None

    # Write/RBAC/GitHub methods are intentionally unimplemented until full Dev 4 migrations land.
    def _unsupported(self) -> Any:
        raise NotImplementedError(
            "SqlAlchemyExportStore only supports read operations for downloads and ZIP exports."
        )

    def create_project(self, *, name: str, description: str | None, owner_id: int) -> ProjectDTO:
        return self._unsupported()

    def create_folder(self, *, project_id: int, name: str, parent_folder_id: int | None) -> FolderDTO:
        return self._unsupported()

    def delete_folder(self, project_id: int, folder_id: int) -> None:
        self._unsupported()

    def create_file(
        self,
        *,
        project_id: int,
        folder_id: int | None,
        name: str,
        file_path: str,
        language: str,
        content: str | None,
    ) -> FileDTO:
        return self._unsupported()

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
    ) -> FileDTO:
        return self._unsupported()

    def delete_file(self, project_id: int, file_id: int) -> None:
        self._unsupported()

    def get_member(self, project_id: int, user_id: int) -> ProjectMemberDTO | None:
        return None

    def list_members(self, project_id: int) -> list[ProjectMemberDTO]:
        return []

    def upsert_member(
        self,
        *,
        project_id: int,
        user_id: int,
        role: ProjectRole,
        invited_by: int | None,
    ) -> ProjectMemberDTO:
        return self._unsupported()

    def remove_member(self, project_id: int, user_id: int) -> bool:
        return self._unsupported()

    def create_share_link(
        self,
        *,
        project_id: int,
        token_hash: str,
        permission: ProjectRole,
        expires_at: datetime | None,
        created_by: int,
        single_use: bool = False,
    ) -> ShareLinkDTO:
        return self._unsupported()

    def list_share_links(self, project_id: int) -> list[ShareLinkDTO]:
        return []

    def get_share_link_by_id(self, project_id: int, link_id: int) -> ShareLinkDTO | None:
        return None

    def get_share_link_by_hash(self, token_hash: str) -> ShareLinkDTO | None:
        return None

    def revoke_share_link(
        self, project_id: int, link_id: int, revoked_at: datetime
    ) -> ShareLinkDTO | None:
        return self._unsupported()

    def mark_share_link_redeemed(self, link_id: int, redeemed_at: datetime) -> None:
        self._unsupported()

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
    ) -> GitHubOAuthTransactionDTO:
        return self._unsupported()

    def get_github_oauth_transaction(self, jti: str) -> GitHubOAuthTransactionDTO | None:
        return None

    def mark_github_oauth_transaction_consumed(self, jti: str, *, consumed_at: datetime) -> bool:
        return self._unsupported()

    def get_github_connection(self, user_id: int) -> GitHubConnectionDTO | None:
        return None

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
    ) -> GitHubConnectionDTO:
        return self._unsupported()

    def delete_github_connection(self, user_id: int) -> bool:
        return self._unsupported()

    def get_repository_link(self, project_id: int) -> RepositoryLinkDTO | None:
        return None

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
    ) -> RepositoryLinkDTO:
        return self._unsupported()


def get_live_export_store(
    db: Annotated[Session, Depends(get_db)],
) -> SqlAlchemyExportStore:
    """FastAPI dependency returning a SQLAlchemy-backed store for exports."""
    return SqlAlchemyExportStore(db)


def get_live_authenticated_user(
    current_user: Annotated[User, Depends(get_current_user)],
) -> UserDTO:
    """FastAPI dependency adapting authenticated SQLAlchemy User to UserDTO."""
    return UserDTO(
        id=current_user.id,
        name=current_user.name,
        email=current_user.email,
    )
