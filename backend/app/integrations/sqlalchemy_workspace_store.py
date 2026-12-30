"""SQLAlchemy 2.x PostgreSQL implementation of ``WorkspaceStoreProtocol``."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
import threading
import time
from typing import Any

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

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
from app.models.github_connection import GitHubConnection
from app.models.github_oauth_transaction import GitHubOAuthTransaction
from app.models.project import Project
from app.models.project_member import ProjectMember
from app.models.repository_link import RepositoryLink
from app.models.share_link import ShareLink
from app.models.user import User
from app.services.d4_exceptions import ResourceConflictError

_CLEANUP_LOCK = threading.Lock()
_LAST_OAUTH_CLEANUP_MONOTONIC = 0.0


def _to_user_dto(user: User) -> UserDTO:
    return UserDTO(id=user.id, name=user.name, email=user.email)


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
        version=file_obj.version,
    )


def _to_member_dto(member: ProjectMember, user: User | None = None) -> ProjectMemberDTO:
    resolved_user = user if user is not None else member.user
    return ProjectMemberDTO(
        id=member.id,
        project_id=member.project_id,
        user_id=member.user_id,
        role=ProjectRole(member.role),
        invited_by=member.invited_by,
        created_at=member.created_at,
        user_email=resolved_user.email if resolved_user is not None else None,
        user_name=resolved_user.name if resolved_user is not None else None,
    )


def _to_share_link_dto(link: ShareLink) -> ShareLinkDTO:
    return ShareLinkDTO(
        id=link.id,
        project_id=link.project_id,
        token_hash=link.token_hash,
        permission=ProjectRole(link.permission),
        expires_at=link.expires_at,
        revoked_at=link.revoked_at,
        created_by=link.created_by,
        created_at=link.created_at,
        single_use=link.single_use,
        redeemed_at=link.redeemed_at,
    )


def _to_oauth_tx_dto(tx: GitHubOAuthTransaction) -> GitHubOAuthTransactionDTO:
    return GitHubOAuthTransactionDTO(
        jti=tx.jti,
        user_id=tx.user_id,
        state_hash=tx.state_hash,
        code_verifier=tx.code_verifier,
        code_challenge=tx.code_challenge,
        redirect_uri=tx.redirect_uri,
        redirect_to=tx.redirect_to,
        expires_at=tx.expires_at,
        created_at=tx.created_at,
        consumed_at=tx.consumed_at,
    )


def _to_github_connection_dto(conn: GitHubConnection) -> GitHubConnectionDTO:
    return GitHubConnectionDTO(
        id=conn.id,
        user_id=conn.user_id,
        github_user_id=conn.github_user_id,
        github_login=conn.github_login,
        access_token_encrypted=conn.access_token_encrypted,
        scopes=list(conn.scopes or []),
        connected_at=conn.connected_at,
        updated_at=conn.updated_at,
        refresh_token_encrypted=conn.refresh_token_encrypted,
        token_expires_at=conn.token_expires_at,
    )


def _to_repo_link_dto(link: RepositoryLink) -> RepositoryLinkDTO:
    return RepositoryLinkDTO(
        id=link.id,
        project_id=link.project_id,
        github_connection_id=link.github_connection_id,
        repository_id=link.repository_id,
        repository_full_name=link.repository_full_name,
        default_branch=link.default_branch,
        selected_branch=link.selected_branch,
        last_synced_sha=link.last_synced_sha,
        sync_metadata=dict(link.sync_metadata or {}),
        created_at=link.created_at,
        updated_at=link.updated_at,
    )


class SQLAlchemyWorkspaceStore:
    """PostgreSQL-backed ``WorkspaceStoreProtocol`` using a request-scoped ``Session``."""

    def __init__(
        self,
        db: Session,
        *,
        rbac_active: bool = True,
        oauth_cleanup_interval_seconds: int = 300,
        oauth_cleanup_batch_size: int = 100,
    ) -> None:
        self._db = db
        self._rbac_active = rbac_active
        self._tx_depth = 0
        self._oauth_cleanup_interval_seconds = max(0, oauth_cleanup_interval_seconds)
        self._oauth_cleanup_batch_size = max(1, oauth_cleanup_batch_size)

    @contextmanager
    def transaction(self) -> Iterator[None]:
        """Provide atomic commit/rollback on outer exit and savepoints when nested."""
        if self._tx_depth > 0:
            self._tx_depth += 1
            try:
                with self._db.begin_nested():
                    yield
            finally:
                self._tx_depth -= 1
            return

        self._tx_depth = 1
        try:
            yield
            self._db.commit()
        except Exception:
            self._db.rollback()
            raise
        finally:
            self._tx_depth = 0

    # --- Users & Projects ---

    def get_user(self, user_id: int) -> UserDTO | None:
        user = self._db.get(User, user_id)
        return _to_user_dto(user) if user is not None else None

    def get_user_by_email(self, email: str) -> UserDTO | None:
        normalized = email.strip().lower()
        user = self._db.scalar(
            select(User).where(func.lower(User.email) == normalized)
        )
        return _to_user_dto(user) if user is not None else None

    def get_project(self, project_id: int) -> ProjectDTO | None:
        project = self._db.get(Project, project_id)
        return _to_project_dto(project) if project is not None else None

    def create_project(
        self,
        *,
        name: str,
        description: str | None,
        owner_id: int,
    ) -> ProjectDTO:
        project = Project(name=name, description=description, owner_id=owner_id)
        self._db.add(project)
        self._db.flush()
        self._db.refresh(project)
        return _to_project_dto(project)

    # --- Folders & Files ---

    def list_folders(self, project_id: int) -> list[FolderDTO]:
        stmt = (
            select(Folder)
            .where(Folder.project_id == project_id)
            .order_by(Folder.id.asc())
        )
        return [_to_folder_dto(folder) for folder in self._db.scalars(stmt).all()]

    def get_folder(self, project_id: int, folder_id: int) -> FolderDTO | None:
        folder = self._db.scalar(
            select(Folder).where(
                Folder.id == folder_id,
                Folder.project_id == project_id,
            )
        )
        return _to_folder_dto(folder) if folder is not None else None

    def create_folder(
        self,
        *,
        project_id: int,
        name: str,
        parent_folder_id: int | None,
    ) -> FolderDTO:
        folder = Folder(
            name=name,
            project_id=project_id,
            parent_folder_id=parent_folder_id,
        )
        try:
            with self._db.begin_nested():
                self._db.add(folder)
                self._db.flush()
        except IntegrityError as exc:
            raise ResourceConflictError("A folder with this name already exists.") from exc
        self._db.refresh(folder)
        return _to_folder_dto(folder)

    def delete_folder(self, project_id: int, folder_id: int) -> None:
        folder = self._db.scalar(
            select(Folder).where(
                Folder.id == folder_id,
                Folder.project_id == project_id,
            )
        )
        if folder is not None:
            self._db.delete(folder)
            self._db.flush()

    def list_files(self, project_id: int) -> list[FileDTO]:
        stmt = (
            select(File)
            .where(File.project_id == project_id)
            .order_by(File.file_path.asc())
        )
        return [_to_file_dto(file_obj) for file_obj in self._db.scalars(stmt).all()]

    def load_export_files(
        self,
        project_id: int,
        *,
        max_files: int,
        max_bytes: int,
        folder_ids: set[int] | None = None,
    ) -> list[FileDTO]:
        from app.integrations.sqlalchemy_export_store import load_bounded_export_files

        return load_bounded_export_files(
            self._db,
            project_id,
            max_files=max_files,
            max_bytes=max_bytes,
            folder_ids=folder_ids,
        )

    def get_file(self, project_id: int, file_id: int) -> FileDTO | None:
        file_obj = self._db.scalar(
            select(File).where(
                File.id == file_id,
                File.project_id == project_id,
            )
        )
        return _to_file_dto(file_obj) if file_obj is not None else None

    def get_file_by_path(self, project_id: int, file_path: str) -> FileDTO | None:
        file_obj = self._db.scalar(
            select(File).where(
                File.project_id == project_id,
                File.file_path == file_path,
            )
        )
        return _to_file_dto(file_obj) if file_obj is not None else None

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
        file_obj = File(
            name=name,
            file_path=file_path,
            language=language,
            content=content,
            project_id=project_id,
            folder_id=folder_id,
            version=1,
        )
        try:
            with self._db.begin_nested():
                self._db.add(file_obj)
                self._db.flush()
        except IntegrityError as exc:
            raise ResourceConflictError(
                "A file already exists at this path in the project."
            ) from exc
        self._db.refresh(file_obj)
        return _to_file_dto(file_obj)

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
        values: dict[str, Any] = {
            "version": File.version + 1,
            "updated_at": func.now(),
        }
        if name is not None:
            values["name"] = name
        if file_path is not None:
            values["file_path"] = file_path
        if language is not None:
            values["language"] = language
        if update_content:
            values["content"] = content

        where_clauses = [File.id == file_id, File.project_id == project_id]
        if expected_version is not None:
            where_clauses.append(File.version == expected_version)
        if expected_updated_at is not None:
            where_clauses.append(File.updated_at == expected_updated_at)

        stmt = update(File).where(*where_clauses).values(**values).returning(File)
        try:
            with self._db.begin_nested():
                updated = self._db.scalars(
                    stmt,
                    execution_options={"populate_existing": True},
                ).first()
        except IntegrityError as exc:
            raise ResourceConflictError("A file already exists at this path.") from exc

        if updated is None:
            current = self.get_file(project_id, file_id)
            if current is None:
                raise KeyError(file_id)
            details: dict[str, Any] = {
                "file_id": current.id,
                "current_version": current.version,
                "current_updated_at": current.updated_at.isoformat(),
            }
            if expected_version is not None:
                details["expected_version"] = expected_version
            if expected_updated_at is not None:
                details["expected_updated_at"] = expected_updated_at.isoformat()
            raise ResourceConflictError(
                "File was modified concurrently.",
                details=details,
            )

        self._db.refresh(updated)
        return _to_file_dto(updated)

    def delete_file(self, project_id: int, file_id: int) -> None:
        self._db.execute(
            delete(File).where(
                File.id == file_id,
                File.project_id == project_id,
            )
        )
        self._db.flush()

    # --- RBAC & Sharing ---

    def rbac_enabled(self) -> bool:
        return self._rbac_active

    def get_member(self, project_id: int, user_id: int) -> ProjectMemberDTO | None:
        row = self._db.execute(
            select(ProjectMember, User)
            .join(User, ProjectMember.user_id == User.id)
            .where(
                ProjectMember.project_id == project_id,
                ProjectMember.user_id == user_id,
            )
        ).first()
        if row is None:
            return None
        member, user = row
        return _to_member_dto(member, user)

    def list_members_paginated(
        self,
        project_id: int,
        *,
        limit: int | None = None,
        offset: int = 0,
    ) -> tuple[list[ProjectMemberDTO], int | None]:
        total: int | None = None
        if limit is not None:
            total = (
                self._db.scalar(
                    select(func.count(ProjectMember.id)).where(
                        ProjectMember.project_id == project_id
                    )
                )
                or 0
            )

        stmt = (
            select(ProjectMember, User)
            .join(User, ProjectMember.user_id == User.id)
            .where(ProjectMember.project_id == project_id)
            .order_by(ProjectMember.created_at.asc(), ProjectMember.id.asc())
        )
        if offset > 0:
            stmt = stmt.offset(offset)
        if limit is not None:
            stmt = stmt.limit(limit)

        rows = self._db.execute(stmt).all()
        return [_to_member_dto(member, user) for member, user in rows], total

    def list_members(self, project_id: int) -> list[ProjectMemberDTO]:
        members, _ = self.list_members_paginated(project_id)
        return members

    def upsert_member(
        self,
        *,
        project_id: int,
        user_id: int,
        role: ProjectRole,
        invited_by: int | None,
    ) -> ProjectMemberDTO:
        existing = self._db.scalar(
            select(ProjectMember).where(
                ProjectMember.project_id == project_id,
                ProjectMember.user_id == user_id,
            )
        )
        if existing is not None:
            existing.role = role.value
            self._db.flush()
            self._db.refresh(existing)
            user = self._db.get(User, user_id)
            return _to_member_dto(existing, user)

        member = ProjectMember(
            project_id=project_id,
            user_id=user_id,
            role=role.value,
            invited_by=invited_by,
        )
        self._db.add(member)
        self._db.flush()
        self._db.refresh(member)
        user = self._db.get(User, user_id)
        return _to_member_dto(member, user)

    def remove_member(self, project_id: int, user_id: int) -> bool:
        result = self._db.execute(
            delete(ProjectMember).where(
                ProjectMember.project_id == project_id,
                ProjectMember.user_id == user_id,
            )
        )
        self._db.flush()
        return (result.rowcount or 0) > 0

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
        link = ShareLink(
            project_id=project_id,
            token_hash=token_hash,
            permission=permission.value,
            expires_at=expires_at,
            created_by=created_by,
            single_use=single_use,
        )
        self._db.add(link)
        self._db.flush()
        self._db.refresh(link)
        return _to_share_link_dto(link)

    def list_share_links(self, project_id: int) -> list[ShareLinkDTO]:
        stmt = (
            select(ShareLink)
            .where(ShareLink.project_id == project_id)
            .order_by(ShareLink.created_at.desc(), ShareLink.id.desc())
        )
        return [_to_share_link_dto(link) for link in self._db.scalars(stmt).all()]

    def get_share_link_by_id(self, project_id: int, link_id: int) -> ShareLinkDTO | None:
        link = self._db.scalar(
            select(ShareLink).where(
                ShareLink.id == link_id,
                ShareLink.project_id == project_id,
            )
        )
        return _to_share_link_dto(link) if link is not None else None

    def get_share_link_by_hash(self, token_hash: str) -> ShareLinkDTO | None:
        link = self._db.scalar(
            select(ShareLink).where(ShareLink.token_hash == token_hash)
        )
        return _to_share_link_dto(link) if link is not None else None

    def revoke_share_link(
        self,
        project_id: int,
        link_id: int,
        revoked_at: datetime,
    ) -> ShareLinkDTO | None:
        stmt = (
            update(ShareLink)
            .where(
                ShareLink.id == link_id,
                ShareLink.project_id == project_id,
            )
            .values(revoked_at=revoked_at)
            .returning(ShareLink)
        )
        link = self._db.scalars(
            stmt,
            execution_options={"populate_existing": True},
        ).first()
        if link is None:
            return None
        self._db.flush()
        return _to_share_link_dto(link)

    def mark_share_link_redeemed(self, link_id: int, redeemed_at: datetime) -> bool:
        stmt = (
            update(ShareLink)
            .where(
                ShareLink.id == link_id,
                ShareLink.redeemed_at.is_(None),
                ShareLink.revoked_at.is_(None),
                or_(
                    ShareLink.expires_at.is_(None),
                    ShareLink.expires_at > redeemed_at,
                ),
            )
            .values(redeemed_at=redeemed_at)
        )
        result = self._db.execute(stmt)
        self._db.flush()
        return (result.rowcount or 0) == 1

    # --- GitHub OAuth Transactions, Connections & Repository Links ---

    def cleanup_expired_oauth_transactions(
        self,
        *,
        now: datetime | None = None,
        batch_size: int | None = None,
    ) -> int:
        """Delete a bounded batch of safely expired OAuth transactions."""
        current_time = now or datetime.now(UTC)
        cutoff = current_time - timedelta(minutes=1)
        limit = batch_size or self._oauth_cleanup_batch_size
        stale_jtis = (
            select(GitHubOAuthTransaction.jti)
            .where(GitHubOAuthTransaction.expires_at < cutoff)
            .limit(limit)
        )
        result = self._db.execute(
            delete(GitHubOAuthTransaction).where(
                GitHubOAuthTransaction.jti.in_(stale_jtis)
            )
        )
        self._db.flush()
        return int(result.rowcount or 0)

    def _maybe_cleanup_expired_oauth_transactions(self, now: datetime) -> None:
        global _LAST_OAUTH_CLEANUP_MONOTONIC
        if self._oauth_cleanup_interval_seconds <= 0:
            return
        now_mono = time.monotonic()
        with _CLEANUP_LOCK:
            if now_mono - _LAST_OAUTH_CLEANUP_MONOTONIC < self._oauth_cleanup_interval_seconds:
                return
            _LAST_OAUTH_CLEANUP_MONOTONIC = now_mono
        self.cleanup_expired_oauth_transactions(now=now)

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
        self._maybe_cleanup_expired_oauth_transactions(datetime.now(UTC))
        tx = GitHubOAuthTransaction(
            jti=jti,
            user_id=user_id,
            state_hash=state_hash,
            code_verifier=code_verifier,
            code_challenge=code_challenge,
            redirect_uri=redirect_uri,
            redirect_to=redirect_to,
            expires_at=expires_at,
        )
        self._db.add(tx)
        self._db.flush()
        self._db.refresh(tx)
        return _to_oauth_tx_dto(tx)

    def get_github_oauth_transaction(self, jti: str) -> GitHubOAuthTransactionDTO | None:
        tx = self._db.get(GitHubOAuthTransaction, jti)
        return _to_oauth_tx_dto(tx) if tx is not None else None

    def mark_github_oauth_transaction_consumed(
        self,
        jti: str,
        *,
        consumed_at: datetime,
    ) -> bool:
        stmt = (
            update(GitHubOAuthTransaction)
            .where(
                GitHubOAuthTransaction.jti == jti,
                GitHubOAuthTransaction.consumed_at.is_(None),
            )
            .values(consumed_at=consumed_at)
        )
        result = self._db.execute(stmt)
        self._db.flush()
        return (result.rowcount or 0) == 1

    def get_github_connection(self, user_id: int) -> GitHubConnectionDTO | None:
        conn = self._db.scalar(
            select(GitHubConnection).where(GitHubConnection.user_id == user_id)
        )
        return _to_github_connection_dto(conn) if conn is not None else None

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
        conflict_conn = self._db.scalar(
            select(GitHubConnection).where(
                GitHubConnection.github_user_id == github_user_id,
                GitHubConnection.user_id != user_id,
            )
        )
        if conflict_conn is not None:
            raise ResourceConflictError(
                "This GitHub account is already connected to another CodeSpace user."
            )

        existing = self._db.scalar(
            select(GitHubConnection).where(GitHubConnection.user_id == user_id)
        )
        if existing is not None:
            existing.github_user_id = github_user_id
            existing.github_login = github_login
            existing.access_token_encrypted = access_token_encrypted
            existing.scopes = list(scopes)
            existing.refresh_token_encrypted = refresh_token_encrypted
            existing.token_expires_at = token_expires_at
            self._db.flush()
            self._db.refresh(existing)
            return _to_github_connection_dto(existing)

        conn = GitHubConnection(
            user_id=user_id,
            github_user_id=github_user_id,
            github_login=github_login,
            access_token_encrypted=access_token_encrypted,
            scopes=list(scopes),
            refresh_token_encrypted=refresh_token_encrypted,
            token_expires_at=token_expires_at,
        )
        self._db.add(conn)
        self._db.flush()
        self._db.refresh(conn)
        return _to_github_connection_dto(conn)

    def delete_github_connection(self, user_id: int) -> bool:
        result = self._db.execute(
            delete(GitHubConnection).where(GitHubConnection.user_id == user_id)
        )
        self._db.flush()
        return (result.rowcount or 0) > 0

    def get_repository_link(self, project_id: int) -> RepositoryLinkDTO | None:
        link = self._db.scalar(
            select(RepositoryLink).where(RepositoryLink.project_id == project_id)
        )
        return _to_repo_link_dto(link) if link is not None else None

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
        existing = self._db.scalar(
            select(RepositoryLink).where(RepositoryLink.project_id == project_id)
        )
        if existing is not None:
            existing.github_connection_id = github_connection_id
            existing.repository_id = repository_id
            existing.repository_full_name = repository_full_name
            existing.default_branch = default_branch
            existing.selected_branch = selected_branch
            existing.last_synced_sha = last_synced_sha
            existing.sync_metadata = dict(sync_metadata or {})
            self._db.flush()
            self._db.refresh(existing)
            return _to_repo_link_dto(existing)

        link = RepositoryLink(
            project_id=project_id,
            github_connection_id=github_connection_id,
            repository_id=repository_id,
            repository_full_name=repository_full_name,
            default_branch=default_branch,
            selected_branch=selected_branch,
            last_synced_sha=last_synced_sha,
            sync_metadata=dict(sync_metadata or {}),
        )
        self._db.add(link)
        self._db.flush()
        self._db.refresh(link)
        return _to_repo_link_dto(link)
