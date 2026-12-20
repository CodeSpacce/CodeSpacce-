"""Synchronous FastAPI router for GitHub OAuth, discovery, import, and sync."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, Response, status
from fastapi.responses import RedirectResponse

from app.integrations.backend_contracts import (
    Developer4Settings,
    UserDTO,
    WorkspaceStoreProtocol,
    get_authenticated_user,
    get_d4_settings,
    get_workspace_store,
)
from app.schemas.github import (
    GitHubBranchSummary,
    GitHubConnectionStatusResponse,
    GitHubConnectResponse,
    GitHubDisconnectResponse,
    GitHubImportRequest,
    GitHubImportResponse,
    GitHubPullResponse,
    GitHubPushRequest,
    GitHubPushResponse,
    GitHubRepoListResponse,
    GitHubRepoSummary,
    GitHubSyncStatusResponse,
)
from app.services import github_import_service, github_oauth_service, github_sync_service
from app.services.github_client import GitHubClient

router = APIRouter(tags=["github"])


def get_github_client(
    settings: Annotated[Developer4Settings, Depends(get_d4_settings)],
) -> GitHubClient:
    return GitHubClient(settings)


@router.get("/github/connect", response_model=GitHubConnectResponse)
def connect_github(
    response: Response,
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    settings: Annotated[Developer4Settings, Depends(get_d4_settings)],
    redirect_to: str | None = Query(default=None),
) -> GitHubConnectResponse:
    """Initiate GitHub OAuth linking for the currently authenticated user."""
    auth_url, state_cookie_token = github_oauth_service.initiate_github_connect(
        user_id=current_user.id,
        settings=settings,
        redirect_to=redirect_to,
    )
    response.set_cookie(
        key=settings.github_oauth_state_cookie_name,
        value=state_cookie_token,
        max_age=settings.github_oauth_state_expire_minutes * 60,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/github/callback",
    )
    return GitHubConnectResponse(authorization_url=auth_url)


@router.get("/github/callback")
def github_callback(
    request: Request,
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
    client: Annotated[GitHubClient, Depends(get_github_client)],
    settings: Annotated[Developer4Settings, Depends(get_d4_settings)],
    code: str | None = Query(default=None),
    state: str | None = Query(default=None),
    error: str | None = Query(default=None),
) -> RedirectResponse:
    """Validate OAuth state, encrypt GitHub token, and redirect back to frontend."""
    state_cookie = request.cookies.get(settings.github_oauth_state_cookie_name)
    _conn, redirect_url = github_oauth_service.complete_github_callback(
        store,
        client,
        settings,
        current_user_id=current_user.id,
        code=code,
        state=state,
        state_cookie_token=state_cookie,
        error=error,
    )
    redirect = RedirectResponse(url=redirect_url, status_code=status.HTTP_302_FOUND)
    redirect.delete_cookie(
        key=settings.github_oauth_state_cookie_name,
        path="/github/callback",
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
    )
    return redirect


@router.get("/github/connection", response_model=GitHubConnectionStatusResponse)
def github_connection_status(
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
) -> GitHubConnectionStatusResponse:
    """Return non-sensitive GitHub connection status for the current user."""
    conn = store.get_github_connection(current_user.id)
    if conn is None:
        return GitHubConnectionStatusResponse(connected=False)
    return GitHubConnectionStatusResponse(
        connected=True,
        github_user_id=conn.github_user_id,
        github_login=conn.github_login,
        scopes=conn.scopes,
        connected_at=conn.connected_at,
        updated_at=conn.updated_at,
    )


@router.delete("/github/connection", response_model=GitHubDisconnectResponse)
def disconnect_github(
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
) -> GitHubDisconnectResponse:
    """Revoke local stored GitHub credentials for the current user."""
    removed = github_oauth_service.disconnect_github_account(store, user_id=current_user.id)
    return GitHubDisconnectResponse(disconnected=removed)


@router.get("/github/repositories", response_model=GitHubRepoListResponse)
def list_github_repositories(
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
    client: Annotated[GitHubClient, Depends(get_github_client)],
    settings: Annotated[Developer4Settings, Depends(get_d4_settings)],
    page: int = Query(default=1, ge=1, le=100),
    per_page: int = Query(default=30, ge=1, le=100),
    q: str | None = Query(default=None, max_length=100),
) -> GitHubRepoListResponse:
    """List or search repositories accessible to the user's connected GitHub account."""
    _conn, token = github_oauth_service.get_decrypted_user_token(
        store,
        user_id=current_user.id,
        settings=settings,
    )
    repos, has_next = client.list_repositories(token, page=page, per_page=per_page, query=q)
    return GitHubRepoListResponse(
        items=[
            GitHubRepoSummary(
                id=r.id,
                name=r.name,
                full_name=r.full_name,
                owner=r.owner,
                private=r.private,
                default_branch=r.default_branch,
                html_url=r.html_url,
                description=r.description,
            )
            for r in repos
        ],
        page=page,
        per_page=per_page,
        has_next=has_next,
    )


@router.get("/github/repositories/{owner}/{repo}/branches", response_model=list[GitHubBranchSummary])
def list_github_branches(
    owner: str,
    repo: str,
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
    client: Annotated[GitHubClient, Depends(get_github_client)],
    settings: Annotated[Developer4Settings, Depends(get_d4_settings)],
    page: int = Query(default=1, ge=1, le=100),
    per_page: int = Query(default=30, ge=1, le=100),
) -> list[GitHubBranchSummary]:
    """List branches for a specific repository."""
    _conn, token = github_oauth_service.get_decrypted_user_token(
        store,
        user_id=current_user.id,
        settings=settings,
    )
    branches = client.list_branches(token, owner, repo, page=page, per_page=per_page)
    return [
        GitHubBranchSummary(name=b.name, commit_sha=b.commit_sha, protected=b.protected)
        for b in branches
    ]


@router.post("/projects/github/import", response_model=GitHubImportResponse, status_code=status.HTTP_201_CREATED)
def import_github_repository(
    payload: GitHubImportRequest,
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
    client: Annotated[GitHubClient, Depends(get_github_client)],
    settings: Annotated[Developer4Settings, Depends(get_d4_settings)],
) -> GitHubImportResponse:
    """Import a GitHub repository/branch into a new CodeSpacce project."""
    result = github_import_service.import_github_repository(
        store,
        client,
        settings,
        user_id=current_user.id,
        owner=payload.owner,
        repo=payload.repo,
        branch=payload.branch,
        project_name=payload.project_name,
        description=payload.description,
        skip_binary_files=payload.skip_binary_files,
    )
    return GitHubImportResponse(
        project_id=result.project_id,
        repository_full_name=result.repository_full_name,
        selected_branch=result.selected_branch,
        commit_sha=result.commit_sha,
        imported_files=result.imported_files,
        skipped_files=result.skipped_files,
    )


@router.get("/projects/{project_id}/github/status", response_model=GitHubSyncStatusResponse)
def github_sync_status(
    project_id: int,
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
    client: Annotated[GitHubClient, Depends(get_github_client)],
    settings: Annotated[Developer4Settings, Depends(get_d4_settings)],
) -> GitHubSyncStatusResponse:
    """Check synchronization status between project and linked GitHub branch."""
    result = github_sync_service.get_sync_status(
        store,
        client,
        settings,
        project_id=project_id,
        user_id=current_user.id,
    )
    return GitHubSyncStatusResponse(
        repository_full_name=result.repository_full_name,
        branch=result.branch,
        last_synced_sha=result.last_synced_sha,
        remote_head_sha=result.remote_head_sha,
        remote_changed=result.remote_changed,
        local_changed_paths=result.local_changed_paths,
        in_sync=result.in_sync,
    )


@router.post("/projects/{project_id}/github/push", response_model=GitHubPushResponse)
def push_to_github(
    project_id: int,
    payload: GitHubPushRequest,
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
    client: Annotated[GitHubClient, Depends(get_github_client)],
    settings: Annotated[Developer4Settings, Depends(get_d4_settings)],
) -> GitHubPushResponse:
    """Commit and push project changes to the linked GitHub repository."""
    result = github_sync_service.push_project_to_github(
        store,
        client,
        settings,
        project_id=project_id,
        user_id=current_user.id,
        commit_message=payload.commit_message,
        branch=payload.branch,
    )
    return GitHubPushResponse(
        repository_full_name=result.repository_full_name,
        branch=result.branch,
        previous_sha=result.previous_sha,
        commit_sha=result.commit_sha,
        files_committed=result.files_committed,
    )


@router.post("/projects/{project_id}/github/pull", response_model=GitHubPullResponse)
def pull_from_github(
    project_id: int,
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
    client: Annotated[GitHubClient, Depends(get_github_client)],
    settings: Annotated[Developer4Settings, Depends(get_d4_settings)],
) -> GitHubPullResponse:
    """Pull upstream GitHub changes into the linked project safely."""
    result = github_sync_service.pull_from_github(
        store,
        client,
        settings,
        project_id=project_id,
        user_id=current_user.id,
    )
    return GitHubPullResponse(
        repository_full_name=result.repository_full_name,
        branch=result.branch,
        previous_sha=result.previous_sha,
        commit_sha=result.commit_sha,
        added_files=result.added_files,
        updated_files=result.updated_files,
        deleted_files=result.deleted_files,
        skipped_files=result.skipped_files,
    )
