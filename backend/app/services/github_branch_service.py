"""GitHub repository branch creation and deletion services."""

from __future__ import annotations

from app.integrations.backend_contracts import Developer4Settings, WorkspaceStoreProtocol
from app.services.d4_exceptions import PermissionDeniedError
from app.services.github_client import GitHubBranch, GitHubClient, GitHubRepository
from app.services.github_oauth_service import get_decrypted_user_token


def _ensure_branch_write_permission(repo_meta: GitHubRepository) -> None:
    if repo_meta.permissions is None:
        return
    if not (
        repo_meta.permissions.get("push")
        or repo_meta.permissions.get("admin")
        or repo_meta.permissions.get("maintain")
    ):
        raise PermissionDeniedError(
            "Insufficient GitHub repository permissions to manage branches."
        )


def create_repository_branch(
    store: WorkspaceStoreProtocol,
    client: GitHubClient,
    settings: Developer4Settings,
    *,
    user_id: int,
    owner: str,
    repo: str,
    branch: str,
    source_branch: str | None = None,
    source_sha: str | None = None,
) -> GitHubBranch:
    """Create a new GitHub branch from a resolved source branch or commit SHA."""
    _conn, token = get_decrypted_user_token(store, user_id=user_id, settings=settings)
    repo_meta = client.get_repository(token, owner, repo)
    _ensure_branch_write_permission(repo_meta)

    if source_sha is not None:
        target_sha = client.get_commit_sha(token, repo_meta.owner, repo_meta.name, source_sha)
    else:
        base_branch = source_branch or repo_meta.default_branch
        target_sha = client.get_branch_head_sha(
            token, repo_meta.owner, repo_meta.name, base_branch
        )

    return client.create_branch(
        token,
        repo_meta.owner,
        repo_meta.name,
        branch=branch,
        sha=target_sha,
    )


def delete_repository_branch(
    store: WorkspaceStoreProtocol,
    client: GitHubClient,
    settings: Developer4Settings,
    *,
    user_id: int,
    owner: str,
    repo: str,
    branch: str,
) -> tuple[str, str]:
    """Safely delete a non-default, non-protected branch in an authorized GitHub repo."""
    _conn, token = get_decrypted_user_token(store, user_id=user_id, settings=settings)
    repo_meta = client.get_repository(token, owner, repo)
    _ensure_branch_write_permission(repo_meta)

    if branch == repo_meta.default_branch:
        raise PermissionDeniedError(
            f"Cannot delete the repository default branch '{repo_meta.default_branch}'."
        )

    branch_info = client.get_branch(token, repo_meta.owner, repo_meta.name, branch)
    if branch_info.protected:
        raise PermissionDeniedError(f"Cannot delete protected branch '{branch}'.")

    client.delete_branch(token, repo_meta.owner, repo_meta.name, branch=branch)
    return repo_meta.full_name, branch
