"""PostgreSQL-backed tests for ``SQLAlchemyWorkspaceStore`` (Stage A3.2.1)."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
import threading
import uuid

import pytest
from sqlalchemy.orm import Session

from app.database.session import SessionLocal
from app.integrations.backend_contracts import ProjectRole
from app.integrations.sqlalchemy_workspace_store import SQLAlchemyWorkspaceStore
from app.models.user import User
from app.services import sharing_service
from app.services.d4_exceptions import PermissionDeniedError, ResourceConflictError
from app.services.token_crypto import TokenCrypto


def _seed_user(db: Session, *, name: str, email_prefix: str) -> User:
    unique = uuid.uuid4().hex[:10]
    user = User(
        name=name,
        email=f"{email_prefix}-{unique}@example.com",
        auth_provider="email",
        email_verified=True,
    )
    db.add(user)
    db.flush()
    return user


def test_user_and_project_operations(workspace_db: Session) -> None:
    store = SQLAlchemyWorkspaceStore(workspace_db)
    user = _seed_user(workspace_db, name="Alice Dev", email_prefix="alice")

    fetched = store.get_user(user.id)
    assert fetched is not None
    assert fetched.id == user.id
    assert fetched.email == user.email

    by_email = store.get_user_by_email(f"  {user.email.upper()}  ")
    assert by_email == fetched
    assert store.get_user(999_999_999) is None

    project = store.create_project(
        name="Workspace Alpha",
        description="PostgreSQL backed",
        owner_id=user.id,
    )
    assert project.owner_id == user.id
    assert store.get_project(project.id) == project
    assert store.get_project(999_999_999) is None


def test_folder_and_file_crud_and_cross_project_isolation(workspace_db: Session) -> None:
    store = SQLAlchemyWorkspaceStore(workspace_db)
    u1 = _seed_user(workspace_db, name="Owner 1", email_prefix="u1")
    u2 = _seed_user(workspace_db, name="Owner 2", email_prefix="u2")
    p1 = store.create_project(name="P1", description=None, owner_id=u1.id)
    p2 = store.create_project(name="P2", description=None, owner_id=u2.id)

    src = store.create_folder(project_id=p1.id, name="src", parent_folder_id=None)
    nested = store.create_folder(project_id=p1.id, name="utils", parent_folder_id=src.id)
    assert len(store.list_folders(p1.id)) == 2
    assert store.get_folder(p1.id, src.id) == src
    assert store.get_folder(p2.id, src.id) is None

    f_root = store.create_file(
        project_id=p1.id,
        folder_id=None,
        name="README.md",
        file_path="README.md",
        language="markdown",
        content="# Hello",
    )
    f_nested = store.create_file(
        project_id=p1.id,
        folder_id=nested.id,
        name="helpers.py",
        file_path="src/utils/helpers.py",
        language="python",
        content="def ok(): return True\n",
    )
    assert [f.file_path for f in store.list_files(p1.id)] == [
        "README.md",
        "src/utils/helpers.py",
    ]
    assert store.get_file(p1.id, f_nested.id) == f_nested
    assert store.get_file_by_path(p1.id, "src/utils/helpers.py") == f_nested
    assert store.get_file(p2.id, f_nested.id) is None
    assert store.get_file_by_path(p2.id, "src/utils/helpers.py") is None

    # Cross-project delete must not affect p1
    store.delete_folder(p2.id, src.id)
    store.delete_file(p2.id, f_root.id)
    assert store.get_folder(p1.id, src.id) is not None
    assert store.get_file(p1.id, f_root.id) is not None

    # Deleting folder in owning project cascades to nested folder and file
    store.delete_folder(p1.id, src.id)
    assert store.get_folder(p1.id, nested.id) is None
    assert store.get_file(p1.id, f_nested.id) is None

    store.delete_file(p1.id, f_root.id)
    assert store.get_file(p1.id, f_root.id) is None


def test_file_version_optimistic_concurrency(workspace_db: Session) -> None:
    store = SQLAlchemyWorkspaceStore(workspace_db)
    owner = _seed_user(workspace_db, name="Owner", email_prefix="occ")
    project = store.create_project(name="OCC", description=None, owner_id=owner.id)
    file_dto = store.create_file(
        project_id=project.id,
        folder_id=None,
        name="main.py",
        file_path="main.py",
        language="python",
        content="v1",
    )
    assert file_dto.version == 1

    updated = store.update_file(
        project_id=project.id,
        file_id=file_dto.id,
        content="v2",
        update_content=True,
        expected_version=1,
    )
    assert updated.version == 2
    assert updated.content == "v2"

    with pytest.raises(ResourceConflictError) as exc_info:
        store.update_file(
            project_id=project.id,
            file_id=file_dto.id,
            content="stale",
            update_content=True,
            expected_version=1,
        )
    assert exc_info.value.details is not None
    assert exc_info.value.details["current_version"] == 2
    assert store.get_file(project.id, file_dto.id).content == "v2"


def test_member_upsert_and_deletion(workspace_db: Session) -> None:
    store = SQLAlchemyWorkspaceStore(workspace_db)
    assert store.rbac_enabled() is True
    owner = _seed_user(workspace_db, name="Owner", email_prefix="mem-own")
    collab = _seed_user(workspace_db, name="Collab", email_prefix="mem-col")
    project = store.create_project(name="Team", description=None, owner_id=owner.id)

    added = store.upsert_member(
        project_id=project.id,
        user_id=collab.id,
        role=ProjectRole.VIEWER,
        invited_by=owner.id,
    )
    assert added.role == ProjectRole.VIEWER
    assert added.user_email == collab.email
    assert added.user_name == collab.name

    promoted = store.upsert_member(
        project_id=project.id,
        user_id=collab.id,
        role=ProjectRole.EDITOR,
        invited_by=owner.id,
    )
    assert promoted.role == ProjectRole.EDITOR
    assert len(store.list_members(project.id)) == 1
    assert store.get_member(project.id, collab.id).role == ProjectRole.EDITOR

    assert store.remove_member(project.id, collab.id) is True
    assert store.remove_member(project.id, collab.id) is False
    assert store.get_member(project.id, collab.id) is None


def test_share_link_persistence_revocation_and_cross_project_isolation(
    workspace_db: Session,
) -> None:
    store = SQLAlchemyWorkspaceStore(workspace_db)
    owner = _seed_user(workspace_db, name="Owner", email_prefix="sl-own")
    p1 = store.create_project(name="SL1", description=None, owner_id=owner.id)
    p2 = store.create_project(name="SL2", description=None, owner_id=owner.id)

    token_hash = uuid.uuid4().hex * 2
    expires_at = datetime.now(UTC) + timedelta(hours=24)
    link = store.create_share_link(
        project_id=p1.id,
        token_hash=token_hash,
        permission=ProjectRole.EDITOR,
        expires_at=expires_at,
        created_by=owner.id,
        single_use=True,
    )
    assert store.get_share_link_by_id(p1.id, link.id) == link
    assert store.get_share_link_by_id(p2.id, link.id) is None
    assert store.get_share_link_by_hash(token_hash) == link
    assert len(store.list_share_links(p1.id)) == 1

    assert store.revoke_share_link(p2.id, link.id, datetime.now(UTC)) is None
    revoked = store.revoke_share_link(p1.id, link.id, datetime.now(UTC))
    assert revoked is not None
    assert revoked.revoked_at is not None


def test_github_connection_token_encryption_and_repo_link_upsert(
    workspace_db: Session,
) -> None:
    store = SQLAlchemyWorkspaceStore(workspace_db)
    u1 = _seed_user(workspace_db, name="GH1", email_prefix="gh1")
    u2 = _seed_user(workspace_db, name="GH2", email_prefix="gh2")
    crypto = TokenCrypto(TokenCrypto.generate_key())
    raw_token = "gho_super_secret_test_token"
    encrypted = crypto.encrypt(raw_token)
    assert encrypted != raw_token

    gh_uid = int(uuid.uuid4().int % 1_000_000_000)
    conn = store.upsert_github_connection(
        user_id=u1.id,
        github_user_id=gh_uid,
        github_login="octo-dev",
        access_token_encrypted=encrypted,
        scopes=["read:user", "repo"],
    )
    fetched = store.get_github_connection(u1.id)
    assert fetched is not None
    assert fetched.access_token_encrypted == encrypted
    assert crypto.decrypt(fetched.access_token_encrypted) == raw_token

    with pytest.raises(ResourceConflictError):
        store.upsert_github_connection(
            user_id=u2.id,
            github_user_id=gh_uid,
            github_login="octo-dev",
            access_token_encrypted=crypto.encrypt("other"),
            scopes=["repo"],
        )

    project = store.create_project(name="RepoProj", description=None, owner_id=u1.id)
    link1 = store.upsert_repository_link(
        project_id=project.id,
        github_connection_id=conn.id,
        repository_id=4242,
        repository_full_name="octo/demo",
        default_branch="main",
        selected_branch="main",
        last_synced_sha="abc123",
        sync_metadata={"imported_files": 3},
    )
    assert store.get_repository_link(project.id) == link1

    link2 = store.upsert_repository_link(
        project_id=project.id,
        github_connection_id=conn.id,
        repository_id=4242,
        repository_full_name="octo/demo",
        default_branch="main",
        selected_branch="feature/x",
        last_synced_sha="def456",
        sync_metadata={"imported_files": 4},
    )
    assert link2.id == link1.id
    assert link2.selected_branch == "feature/x"
    assert link2.last_synced_sha == "def456"

    assert store.delete_github_connection(u1.id) is True
    assert store.delete_github_connection(u1.id) is False
    assert store.get_github_connection(u1.id) is None


def test_oauth_transaction_consumption_and_expired_cleanup(workspace_db: Session) -> None:
    store = SQLAlchemyWorkspaceStore(workspace_db, oauth_cleanup_interval_seconds=0)
    user = _seed_user(workspace_db, name="OAuth", email_prefix="oauth")
    now = datetime.now(UTC)

    expired_jti = f"exp-{uuid.uuid4().hex}"
    active_jti = f"act-{uuid.uuid4().hex}"
    store.create_github_oauth_transaction(
        jti=expired_jti,
        user_id=user.id,
        state_hash="h1",
        code_verifier="v1",
        code_challenge="c1",
        redirect_uri="http://localhost:8000/github/callback",
        redirect_to="/dashboard",
        expires_at=now - timedelta(minutes=5),
    )
    store.create_github_oauth_transaction(
        jti=active_jti,
        user_id=user.id,
        state_hash="h2",
        code_verifier="v2",
        code_challenge="c2",
        redirect_uri="http://localhost:8000/github/callback",
        redirect_to="/dashboard",
        expires_at=now + timedelta(minutes=10),
    )

    assert store.mark_github_oauth_transaction_consumed(active_jti, consumed_at=now) is True
    assert store.mark_github_oauth_transaction_consumed(active_jti, consumed_at=now) is False

    deleted = store.cleanup_expired_oauth_transactions(now=now, batch_size=50)
    assert deleted >= 1
    assert store.get_github_oauth_transaction(expired_jti) is None
    assert store.get_github_oauth_transaction(active_jti) is not None


def test_transaction_rollback_and_single_use_share_link_race() -> None:
    user_id: int | None = None
    try:
        with SessionLocal() as setup_db:
            store = SQLAlchemyWorkspaceStore(setup_db)
            user = _seed_user(setup_db, name="Race", email_prefix="race")
            user_id = user.id
            setup_db.commit()

            with pytest.raises(RuntimeError, match="abort"):
                with store.transaction():
                    store.create_project(name="RolledBack", description=None, owner_id=user.id)
                    raise RuntimeError("abort")

            with store.transaction():
                project = store.create_project(name="Committed", description=None, owner_id=user.id)
                link = store.create_share_link(
                    project_id=project.id,
                    token_hash=uuid.uuid4().hex * 2,
                    permission=ProjectRole.VIEWER,
                    expires_at=datetime.now(UTC) + timedelta(hours=1),
                    created_by=user.id,
                    single_use=True,
                )

        def _redeem_worker() -> bool:
            with SessionLocal() as worker_db:
                worker_store = SQLAlchemyWorkspaceStore(worker_db)
                with worker_store.transaction():
                    return worker_store.mark_share_link_redeemed(link.id, datetime.now(UTC))

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = [f.result() for f in (pool.submit(_redeem_worker), pool.submit(_redeem_worker))]
        assert sorted(results) == [False, True]
    finally:
        if user_id is not None:
            with SessionLocal() as cleanup_db:
                user_obj = cleanup_db.get(User, user_id)
                if user_obj is not None:
                    cleanup_db.delete(user_obj)
                    cleanup_db.commit()


def test_redeem_share_link_single_use_race_revoked_expired_and_reusable_postgresql() -> None:
    created_user_ids: list[int] = []
    try:
        with SessionLocal() as setup_db:
            store = SQLAlchemyWorkspaceStore(setup_db)
            owner = _seed_user(setup_db, name="SL Owner", email_prefix="slo")
            guest1 = _seed_user(setup_db, name="SL Guest1", email_prefix="slg1")
            guest2 = _seed_user(setup_db, name="SL Guest2", email_prefix="slg2")
            created_user_ids.extend([owner.id, guest1.id, guest2.id])
            setup_db.commit()

            project = store.create_project(name="RaceProj", description=None, owner_id=owner.id)
            setup_db.commit()

            single_link, single_token = sharing_service.create_share_link(
                store,
                project_id=project.id,
                actor_user_id=owner.id,
                permission=ProjectRole.VIEWER,
                expires_in_hours=24,
                single_use=True,
            )
            reusable_link, reusable_token = sharing_service.create_share_link(
                store,
                project_id=project.id,
                actor_user_id=owner.id,
                permission=ProjectRole.EDITOR,
                expires_in_hours=24,
                single_use=False,
            )
            revoked_link, revoked_token = sharing_service.create_share_link(
                store,
                project_id=project.id,
                actor_user_id=owner.id,
                permission=ProjectRole.VIEWER,
                expires_in_hours=24,
                single_use=True,
            )
            sharing_service.revoke_share_link(
                store,
                project_id=project.id,
                link_id=revoked_link.id,
                actor_user_id=owner.id,
            )
            expired_token = f"exp-{uuid.uuid4().hex}"
            with store.transaction():
                expired_link = store.create_share_link(
                    project_id=project.id,
                    token_hash=sharing_service.hash_share_token(expired_token),
                    permission=ProjectRole.VIEWER,
                    expires_at=datetime.now(UTC) - timedelta(minutes=5),
                    created_by=owner.id,
                    single_use=True,
                )

        # 1. Concurrent single-use redemption via sharing_service.redeem_share_link
        barrier = threading.Barrier(2)

        def _concurrent_redeem(uid: int) -> str:
            with SessionLocal() as worker_db:
                worker_store = SQLAlchemyWorkspaceStore(worker_db)
                barrier.wait(timeout=5)
                try:
                    pid, role, joined = sharing_service.redeem_share_link(
                        worker_store,
                        raw_token=single_token,
                        user_id=uid,
                    )
                    assert pid == project.id
                    assert role == ProjectRole.VIEWER
                    assert joined is True
                    return "ok"
                except PermissionDeniedError:
                    return "denied"

        with ThreadPoolExecutor(max_workers=2) as pool:
            f1 = pool.submit(_concurrent_redeem, guest1.id)
            f2 = pool.submit(_concurrent_redeem, guest2.id)
            outcomes = sorted([f1.result(), f2.result()])
        assert outcomes == ["denied", "ok"]

        # 2. Only one membership was granted and link is marked redeemed
        with SessionLocal() as check_db:
            check_store = SQLAlchemyWorkspaceStore(check_db)
            members = check_store.list_members(project.id)
            assert len(members) == 1
            assert check_store.get_share_link_by_id(project.id, single_link.id).redeemed_at is not None

            # Subsequent attempt fails
            with pytest.raises(PermissionDeniedError):
                sharing_service.redeem_share_link(
                    check_store,
                    raw_token=single_token,
                    user_id=guest1.id,
                )

            # Revoked and expired links fail and grant no additional membership
            with pytest.raises(PermissionDeniedError, match="revoked"):
                sharing_service.redeem_share_link(
                    check_store,
                    raw_token=revoked_token,
                    user_id=guest2.id,
                )
            with pytest.raises(PermissionDeniedError, match="expired"):
                sharing_service.redeem_share_link(
                    check_store,
                    raw_token=expired_token,
                    user_id=guest2.id,
                )
            assert check_store.mark_share_link_redeemed(revoked_link.id, datetime.now(UTC)) is False
            assert check_store.mark_share_link_redeemed(expired_link.id, datetime.now(UTC)) is False
            assert len(check_store.list_members(project.id)) == 1

            # Reusable link works for both guests and remains unredeemed
            p_g1, r_g1, j_g1 = sharing_service.redeem_share_link(
                check_store,
                raw_token=reusable_token,
                user_id=guest1.id,
            )
            p_g2, r_g2, j_g2 = sharing_service.redeem_share_link(
                check_store,
                raw_token=reusable_token,
                user_id=guest2.id,
            )
            assert (p_g1, r_g1, j_g1) == (project.id, ProjectRole.EDITOR, True)
            assert (p_g2, r_g2, j_g2) == (project.id, ProjectRole.EDITOR, True)
            assert check_store.get_share_link_by_id(project.id, reusable_link.id).redeemed_at is None
            assert len(check_store.list_members(project.id)) == 2
    finally:
        if created_user_ids:
            with SessionLocal() as cleanup_db:
                for uid in created_user_ids:
                    user_obj = cleanup_db.get(User, uid)
                    if user_obj is not None:
                        cleanup_db.delete(user_obj)
                cleanup_db.commit()
