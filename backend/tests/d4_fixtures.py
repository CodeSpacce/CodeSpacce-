"""Test-only in-memory workspace store & FastAPI test app factory for Developer 4.

Strictly for ``backend/tests/`` while ``origin/Backend`` is unmerged on
``developer-4``. Never imported by production modules under ``backend/app/``.
"""

from __future__ import annotations

from contextlib import contextmanager
import copy
from datetime import UTC, datetime
import threading
from typing import Any, Iterator

from fastapi import FastAPI

from app.database.config import Settings, get_settings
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
    get_authenticated_user,
    get_workspace_store,
)
from app.services.d4_exceptions import (
    PayloadTooLargeError,
    ResourceConflictError,
    register_developer4_exception_handlers,
)
from app.services.token_crypto import TokenCrypto


class InMemoryWorkspaceStore:
    """In-memory implementation of ``WorkspaceStoreProtocol`` with snapshot rollback."""

    def __init__(self, *, rbac_active: bool = False) -> None:
        self._rbac_active = rbac_active
        self._seq = 0
        self._lock = threading.RLock()
        self.users: dict[int, UserDTO] = {}
        self.projects: dict[int, ProjectDTO] = {}
        self.folders: dict[int, FolderDTO] = {}
        self.files: dict[int, FileDTO] = {}
        self.members: dict[tuple[int, int], ProjectMemberDTO] = {}
        self.share_links: dict[int, ShareLinkDTO] = {}
        self.github_oauth_transactions: dict[str, GitHubOAuthTransactionDTO] = {}
        self.github_connections: dict[int, GitHubConnectionDTO] = {}
        self.repository_links: dict[int, RepositoryLinkDTO] = {}

    def _next_id(self) -> int:
        self._seq += 1
        return self._seq

    @contextmanager
    def transaction(self) -> Iterator[None]:
        snapshot = copy.deepcopy(
            (
                self._seq,
                self.users,
                self.projects,
                self.folders,
                self.files,
                self.members,
                self.share_links,
                self.github_oauth_transactions,
                self.github_connections,
                self.repository_links,
            )
        )
        try:
            yield
        except Exception:
            (
                self._seq,
                self.users,
                self.projects,
                self.folders,
                self.files,
                self.members,
                self.share_links,
                self.github_oauth_transactions,
                self.github_connections,
                self.repository_links,
            ) = snapshot
            raise

    def seed_user(self, *, name: str, email: str) -> UserDTO:
        uid = self._next_id()
        user = UserDTO(id=uid, name=name, email=email)
        self.users[uid] = user
        return user

    def get_user(self, user_id: int) -> UserDTO | None:
        return self.users.get(user_id)

    def get_user_by_email(self, email: str) -> UserDTO | None:
        lowered = email.strip().lower()
        for user in self.users.values():
            if user.email.lower() == lowered:
                return user
        return None

    def get_project(self, project_id: int) -> ProjectDTO | None:
        return self.projects.get(project_id)

    def create_project(self, *, name: str, description: str | None, owner_id: int) -> ProjectDTO:
        now = datetime.now(UTC)
        pid = self._next_id()
        project = ProjectDTO(
            id=pid,
            name=name,
            description=description,
            owner_id=owner_id,
            created_at=now,
            updated_at=now,
        )
        self.projects[pid] = project
        return project

    def list_folders(self, project_id: int) -> list[FolderDTO]:
        return [f for f in self.folders.values() if f.project_id == project_id]

    def get_folder(self, project_id: int, folder_id: int) -> FolderDTO | None:
        folder = self.folders.get(folder_id)
        if folder is None or folder.project_id != project_id:
            return None
        return folder

    def create_folder(self, *, project_id: int, name: str, parent_folder_id: int | None) -> FolderDTO:
        for existing in self.folders.values():
            if (
                existing.project_id == project_id
                and existing.parent_folder_id == parent_folder_id
                and existing.name == name
            ):
                raise ResourceConflictError("A folder with this name already exists.")
        now = datetime.now(UTC)
        fid = self._next_id()
        folder = FolderDTO(
            id=fid,
            name=name,
            project_id=project_id,
            parent_folder_id=parent_folder_id,
            created_at=now,
            updated_at=now,
        )
        self.folders[fid] = folder
        return folder

    def delete_folder(self, project_id: int, folder_id: int) -> None:
        to_delete = {folder_id}
        changed = True
        while changed:
            changed = False
            for f in list(self.folders.values()):
                if f.project_id == project_id and f.parent_folder_id in to_delete and f.id not in to_delete:
                    to_delete.add(f.id)
                    changed = True
        for fid in to_delete:
            self.folders.pop(fid, None)
        for file_obj in list(self.files.values()):
            if file_obj.project_id == project_id and file_obj.folder_id in to_delete:
                self.files.pop(file_obj.id, None)

    def list_files(self, project_id: int) -> list[FileDTO]:
        return sorted(
            [f for f in self.files.values() if f.project_id == project_id],
            key=lambda f: f.file_path,
        )

    def load_export_files(
        self,
        project_id: int,
        *,
        max_files: int,
        max_bytes: int,
        folder_ids: set[int] | None = None,
    ) -> list[FileDTO]:
        with self._lock:
            if folder_ids is not None and not folder_ids:
                return []
            files = [f for f in self.files.values() if f.project_id == project_id]
            if folder_ids is not None:
                files = [f for f in files if f.folder_id in folder_ids]
            files.sort(key=lambda f: f.file_path)
            if len(files) > max_files:
                raise PayloadTooLargeError(
                    f"Export exceeds maximum file count of {max_files}."
                )
            total_bytes = sum(len((f.content or "").encode("utf-8")) for f in files)
            if total_bytes > max_bytes:
                raise PayloadTooLargeError(
                    f"Export exceeds maximum archive size of {max_bytes} bytes."
                )
            return [copy.deepcopy(f) for f in files]

    def get_file(self, project_id: int, file_id: int) -> FileDTO | None:
        file_obj = self.files.get(file_id)
        if file_obj is None or file_obj.project_id != project_id:
            return None
        return file_obj

    def get_file_by_path(self, project_id: int, file_path: str) -> FileDTO | None:
        for file_obj in self.files.values():
            if file_obj.project_id == project_id and file_obj.file_path == file_path:
                return file_obj
        return None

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
        if self.get_file_by_path(project_id, file_path) is not None:
            raise ResourceConflictError("A file already exists at this path in the project.")
        now = datetime.now(UTC)
        fid = self._next_id()
        file_obj = FileDTO(
            id=fid,
            name=name,
            file_path=file_path,
            language=language,
            content=content,
            project_id=project_id,
            folder_id=folder_id,
            created_at=now,
            updated_at=now,
            version=1,
        )
        self.files[fid] = file_obj
        return file_obj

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
        file_obj = self.get_file(project_id, file_id)
        if file_obj is None:
            raise KeyError(file_id)
        if expected_version is not None and file_obj.version != expected_version:
            raise ResourceConflictError(
                "File was modified concurrently.",
                details={
                    "file_id": file_obj.id,
                    "expected_version": expected_version,
                    "current_version": file_obj.version,
                    "current_updated_at": file_obj.updated_at.isoformat(),
                },
            )
        if expected_updated_at is not None and file_obj.updated_at != expected_updated_at:
            raise ResourceConflictError(
                "File was modified concurrently.",
                details={
                    "file_id": file_obj.id,
                    "expected_updated_at": expected_updated_at.isoformat(),
                    "current_updated_at": file_obj.updated_at.isoformat(),
                    "current_version": file_obj.version,
                },
            )
        if name is not None:
            file_obj.name = name
        if file_path is not None:
            existing = self.get_file_by_path(project_id, file_path)
            if existing is not None and existing.id != file_id:
                raise ResourceConflictError("A file already exists at this path.")
            file_obj.file_path = file_path
        if language is not None:
            file_obj.language = language
        if update_content:
            file_obj.content = content
        file_obj.version += 1
        file_obj.updated_at = datetime.now(UTC)
        return file_obj

    def delete_file(self, project_id: int, file_id: int) -> None:
        if self.get_file(project_id, file_id) is not None:
            self.files.pop(file_id, None)

    def rbac_enabled(self) -> bool:
        return self._rbac_active

    def get_member(self, project_id: int, user_id: int) -> ProjectMemberDTO | None:
        return self.members.get((project_id, user_id))

    def list_members(self, project_id: int) -> list[ProjectMemberDTO]:
        return [m for (pid, _uid), m in self.members.items() if pid == project_id]

    def upsert_member(
        self,
        *,
        project_id: int,
        user_id: int,
        role: ProjectRole,
        invited_by: int | None,
    ) -> ProjectMemberDTO:
        existing = self.members.get((project_id, user_id))
        user = self.users.get(user_id)
        if existing is not None:
            existing.role = role
            return existing
        mid = self._next_id()
        member = ProjectMemberDTO(
            id=mid,
            project_id=project_id,
            user_id=user_id,
            role=role,
            invited_by=invited_by,
            created_at=datetime.now(UTC),
            user_email=user.email if user else None,
            user_name=user.name if user else None,
        )
        self.members[(project_id, user_id)] = member
        return member

    def remove_member(self, project_id: int, user_id: int) -> bool:
        return self.members.pop((project_id, user_id), None) is not None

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
        lid = self._next_id()
        link = ShareLinkDTO(
            id=lid,
            project_id=project_id,
            token_hash=token_hash,
            permission=permission,
            expires_at=expires_at,
            revoked_at=None,
            created_by=created_by,
            created_at=datetime.now(UTC),
            single_use=single_use,
        )
        self.share_links[lid] = link
        return link

    def list_share_links(self, project_id: int) -> list[ShareLinkDTO]:
        return [link for link in self.share_links.values() if link.project_id == project_id]

    def get_share_link_by_id(self, project_id: int, link_id: int) -> ShareLinkDTO | None:
        link = self.share_links.get(link_id)
        if link is None or link.project_id != project_id:
            return None
        return link

    def get_share_link_by_hash(self, token_hash: str) -> ShareLinkDTO | None:
        for link in self.share_links.values():
            if link.token_hash == token_hash:
                return link
        return None

    def revoke_share_link(self, project_id: int, link_id: int, revoked_at: datetime) -> ShareLinkDTO | None:
        link = self.get_share_link_by_id(project_id, link_id)
        if link is None:
            return None
        link.revoked_at = revoked_at
        return link

    def mark_share_link_redeemed(self, link_id: int, redeemed_at: datetime) -> bool:
        with self._lock:
            link = self.share_links.get(link_id)
            if link is None or link.redeemed_at is not None or link.revoked_at is not None:
                return False
            if link.expires_at is not None:
                exp = (
                    link.expires_at.replace(tzinfo=UTC)
                    if link.expires_at.tzinfo is None
                    else link.expires_at
                )
                now = (
                    redeemed_at.replace(tzinfo=UTC)
                    if redeemed_at.tzinfo is None
                    else redeemed_at
                )
                if exp <= now:
                    return False
            link.redeemed_at = redeemed_at
            return True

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
        tx = GitHubOAuthTransactionDTO(
            jti=jti,
            user_id=user_id,
            state_hash=state_hash,
            code_verifier=code_verifier,
            code_challenge=code_challenge,
            redirect_uri=redirect_uri,
            redirect_to=redirect_to,
            expires_at=expires_at,
            created_at=datetime.now(UTC),
        )
        self.github_oauth_transactions[jti] = tx
        return tx

    def get_github_oauth_transaction(self, jti: str) -> GitHubOAuthTransactionDTO | None:
        return self.github_oauth_transactions.get(jti)

    def mark_github_oauth_transaction_consumed(self, jti: str, *, consumed_at: datetime) -> bool:
        tx = self.github_oauth_transactions.get(jti)
        if tx is None or tx.consumed_at is not None:
            return False
        tx.consumed_at = consumed_at
        return True

    def get_github_connection(self, user_id: int) -> GitHubConnectionDTO | None:
        return self.github_connections.get(user_id)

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
        for existing_uid, existing_conn in self.github_connections.items():
            if existing_uid != user_id and existing_conn.github_user_id == github_user_id:
                raise ResourceConflictError(
                    "This GitHub account is already connected to another CodeSpace user."
                )
        now = datetime.now(UTC)
        existing = self.github_connections.get(user_id)
        cid = existing.id if existing else self._next_id()
        conn = GitHubConnectionDTO(
            id=cid,
            user_id=user_id,
            github_user_id=github_user_id,
            github_login=github_login,
            access_token_encrypted=access_token_encrypted,
            scopes=list(scopes),
            connected_at=existing.connected_at if existing else now,
            updated_at=now,
            refresh_token_encrypted=refresh_token_encrypted,
            token_expires_at=token_expires_at,
        )
        self.github_connections[user_id] = conn
        return conn

    def delete_github_connection(self, user_id: int) -> bool:
        return self.github_connections.pop(user_id, None) is not None

    def get_repository_link(self, project_id: int) -> RepositoryLinkDTO | None:
        return self.repository_links.get(project_id)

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
        now = datetime.now(UTC)
        existing = self.repository_links.get(project_id)
        lid = existing.id if existing else self._next_id()
        link = RepositoryLinkDTO(
            id=lid,
            project_id=project_id,
            github_connection_id=github_connection_id,
            repository_id=repository_id,
            repository_full_name=repository_full_name,
            default_branch=default_branch,
            selected_branch=selected_branch,
            last_synced_sha=last_synced_sha,
            sync_metadata=dict(sync_metadata or {}),
            created_at=existing.created_at if existing else now,
            updated_at=now,
        )
        self.repository_links[project_id] = link
        return link


def make_test_settings(**overrides: Any) -> Settings:
    defaults: dict[str, Any] = {
        "_env_file": None,
        "github_client_id": "test-gh-client-id",
        "github_client_secret": "test-gh-client-secret",
        "github_redirect_uri": "http://testserver/github/callback",
        "github_token_encryption_key": TokenCrypto.generate_key(),
        "jwt_secret_key": "test-d4-jwt-secret-key-at-least-32-chars-long",
        "frontend_url": "http://localhost:5173",
        "cookie_secure": False,
    }
    defaults.update(overrides)
    return Settings(**defaults)


def build_d4_test_app(
    store: InMemoryWorkspaceStore,
    current_user_box: dict[str, UserDTO | None],
    settings: Settings,
    *routers: Any,
) -> FastAPI:
    app = FastAPI(title="Developer 4 Test App")
    register_developer4_exception_handlers(app)
    for router in routers:
        app.include_router(router)
    app.dependency_overrides[get_workspace_store] = lambda: store
    app.dependency_overrides[get_settings] = lambda: settings

    def _override_user() -> UserDTO:
        user = current_user_box.get("user")
        if user is None:
            from app.services.d4_exceptions import UnauthorizedError

            raise UnauthorizedError("Not authenticated.")
        return user

    app.dependency_overrides[get_authenticated_user] = _override_user
    return app
