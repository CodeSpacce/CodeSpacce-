"""GitHub repository commit history and commit detail services."""

from __future__ import annotations

from app.integrations.backend_contracts import Developer4Settings, WorkspaceStoreProtocol
from app.services.github_client import GitHubClient, GitHubCommitDetail, GitHubCommitEntry
from app.services.github_oauth_service import get_decrypted_user_token


def list_repository_commits(
    store: WorkspaceStoreProtocol,
    client: GitHubClient,
    settings: Developer4Settings,
    *,
    user_id: int,
    owner: str,
    repo: str,
    sha: str | None = None,
    path: str | None = None,
    page: int = 1,
    per_page: int = 20,
) -> tuple[list[GitHubCommitEntry], bool, bool]:
    """List paginated commit history for a repository using the caller's GitHub token."""
    _conn, token = get_decrypted_user_token(store, user_id=user_id, settings=settings)
    return client.list_commits(
        token,
        owner,
        repo,
        sha=sha,
        path=path,
        page=page,
        per_page=per_page,
    )


def get_repository_commit_details(
    store: WorkspaceStoreProtocol,
    client: GitHubClient,
    settings: Developer4Settings,
    *,
    user_id: int,
    owner: str,
    repo: str,
    ref: str,
) -> GitHubCommitDetail:
    """Retrieve a single commit and bounded file diff metadata using the caller's token."""
    _conn, token = get_decrypted_user_token(store, user_id=user_id, settings=settings)
    return client.get_commit(token, owner, repo, ref)
