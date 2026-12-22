"""Synchronous FastAPI router for GitHub OAuth, discovery, import, and sync."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, Response, status
from fastapi.responses import JSONResponse, RedirectResponse
from pydantic import AfterValidator

from app.integrations.backend_contracts import (
    Developer4Settings,
    UserDTO,
    WorkspaceStoreProtocol,
    get_authenticated_user,
    get_d4_settings,
    get_workspace_store,
)
from app.schemas.github import (
    GitHubBranchCreateRequest,
    GitHubBranchCreateResponse,
    GitHubBranchDeleteResponse,
    GitHubBranchSummary,
    GitHubCommitDetailResponse,
    GitHubCommitFileChange,
    GitHubCommitListResponse,
    GitHubCommitStats,
    GitHubCommitSummary,
    GitHubCommitUserSummary,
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
    validate_commit_path_filter,
    validate_github_branch_name,
    validate_github_commit_ref,
)
from app.services import (
    github_branch_service,
    github_commit_service,
    github_import_service,
    github_oauth_service,
    github_sync_service,
)
from app.services.d4_exceptions import (
    ConfigurationError,
    PermissionDeniedError,
    RateLimitExceededError,
    ResourceConflictError,
    UnauthorizedError,
    UpstreamServiceError,
    ValidationFailedError,
)
from app.services.github_client import GitHubClient, GitHubCommitEntry, GitHubCommitUserProfile

router = APIRouter(tags=["github"])


def get_github_client(
    settings: Annotated[Developer4Settings, Depends(get_d4_settings)],
) -> GitHubClient:
    return GitHubClient(settings)


def _oauth_cookie_samesite(settings: Developer4Settings) -> str:
    # Top-level GET redirects from github.com require SameSite=Lax (or None with Secure=True).
    if settings.cookie_samesite == "none" and settings.cookie_secure:
        return "none"
    return "lax"


def _set_github_state_cookie(
    response: Response,
    *,
    state_cookie_token: str,
    settings: Developer4Settings,
) -> None:
    response.set_cookie(
        key=settings.github_oauth_state_cookie_name,
        value=state_cookie_token,
        max_age=settings.github_oauth_state_expire_minutes * 60,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=_oauth_cookie_samesite(settings),
        domain=settings.cookie_domain,
        path="/github/callback",
    )


def _clear_github_state_cookie(
    response: Response,
    *,
    settings: Developer4Settings,
) -> None:
    response.delete_cookie(
        key=settings.github_oauth_state_cookie_name,
        path="/github/callback",
        domain=settings.cookie_domain,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=_oauth_cookie_samesite(settings),
    )


@router.get("/github/connect", response_model=GitHubConnectResponse)
def connect_github(
    response: Response,
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
    settings: Annotated[Developer4Settings, Depends(get_d4_settings)],
    redirect_to: str | None = Query(default=None),
) -> GitHubConnectResponse:
    """Initiate GitHub OAuth linking for the currently authenticated user."""
    auth_url, state_cookie_token = github_oauth_service.initiate_github_connect(
        store,
        user_id=current_user.id,
        settings=settings,
        redirect_to=redirect_to,
    )
    _set_github_state_cookie(
        response,
        state_cookie_token=state_cookie_token,
        settings=settings,
    )
    return GitHubConnectResponse(authorization_url=auth_url)


@router.get("/github/callback")
def github_callback(
    request: Request,
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
    client: Annotated[GitHubClient, Depends(get_github_client)],
    settings: Annotated[Developer4Settings, Depends(get_d4_settings)],
    code: str | None = Query(default=None),
    state: str | None = Query(default=None),
    error: str | None = Query(default=None),
) -> Response:
    """Validate OAuth state cookie + PKCE transaction, store encrypted token, and redirect."""
    state_cookie = request.cookies.get(settings.github_oauth_state_cookie_name)
    try:
        _conn, redirect_url = github_oauth_service.complete_github_callback(
            store,
            client,
            settings,
            code=code,
            state=state,
            state_cookie_token=state_cookie,
            error=error,
        )
    except (
        ValidationFailedError,
        UnauthorizedError,
        PermissionDeniedError,
        ResourceConflictError,
        RateLimitExceededError,
        UpstreamServiceError,
        ConfigurationError,
    ) as exc:
        status_map = {
            ValidationFailedError: status.HTTP_400_BAD_REQUEST,
            UnauthorizedError: status.HTTP_401_UNAUTHORIZED,
            PermissionDeniedError: status.HTTP_403_FORBIDDEN,
            ResourceConflictError: status.HTTP_409_CONFLICT,
            RateLimitExceededError: status.HTTP_429_TOO_MANY_REQUESTS,
            UpstreamServiceError: status.HTTP_502_BAD_GATEWAY,
            ConfigurationError: status.HTTP_503_SERVICE_UNAVAILABLE,
        }
        status_code = status_map[type(exc)]
        body: dict[str, object] = {"detail": str(exc)}
        headers: dict[str, str] = {}
        if isinstance(exc, ResourceConflictError) and exc.details is not None:
            body["conflict"] = exc.details
        if isinstance(exc, RateLimitExceededError) and exc.retry_after is not None:
            headers["Retry-After"] = str(exc.retry_after)
        err_response = JSONResponse(status_code=status_code, content=body, headers=headers)
        _clear_github_state_cookie(err_response, settings=settings)
        return err_response

    redirect = RedirectResponse(url=redirect_url, status_code=status.HTTP_302_FOUND)
    _clear_github_state_cookie(redirect, settings=settings)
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


@router.post(
    "/github/repositories/{owner}/{repo}/branches",
    response_model=GitHubBranchCreateResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_github_branch(
    owner: str,
    repo: str,
    payload: GitHubBranchCreateRequest,
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
    client: Annotated[GitHubClient, Depends(get_github_client)],
    settings: Annotated[Developer4Settings, Depends(get_d4_settings)],
) -> GitHubBranchCreateResponse:
    """Create a new branch in an authorized GitHub repository."""
    created = github_branch_service.create_repository_branch(
        store,
        client,
        settings,
        user_id=current_user.id,
        owner=owner,
        repo=repo,
        branch=payload.branch,
        source_branch=payload.source_branch,
        source_sha=payload.source_sha,
    )
    return GitHubBranchCreateResponse(
        name=created.name,
        ref=f"refs/heads/{created.name}",
        commit_sha=created.commit_sha,
        protected=created.protected,
    )


@router.delete(
    "/github/repositories/{owner}/{repo}/branches/{branch:path}",
    response_model=GitHubBranchDeleteResponse,
)
def delete_github_branch(
    owner: str,
    repo: str,
    branch: Annotated[str, AfterValidator(validate_github_branch_name)],
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
    client: Annotated[GitHubClient, Depends(get_github_client)],
    settings: Annotated[Developer4Settings, Depends(get_d4_settings)],
) -> GitHubBranchDeleteResponse:
    """Delete a non-default, non-protected branch in an authorized GitHub repository."""
    repo_full_name, deleted_branch = github_branch_service.delete_repository_branch(
        store,
        client,
        settings,
        user_id=current_user.id,
        owner=owner,
        repo=repo,
        branch=branch,
    )
    return GitHubBranchDeleteResponse(
        deleted=True,
        branch=deleted_branch,
        repository_full_name=repo_full_name,
    )


def _commit_user_to_schema(
    profile: GitHubCommitUserProfile | None,
) -> GitHubCommitUserSummary | None:
    if profile is None:
        return None
    return GitHubCommitUserSummary(
        id=profile.id,
        login=profile.login,
        avatar_url=profile.avatar_url,
        html_url=profile.html_url,
    )


def _commit_entry_to_schema(entry: GitHubCommitEntry) -> GitHubCommitSummary:
    return GitHubCommitSummary(
        sha=entry.sha,
        short_sha=entry.short_sha,
        message=entry.message,
        author_name=entry.author_name,
        author_email=entry.author_email,
        author_date=entry.author_date,
        author_profile=_commit_user_to_schema(entry.author_profile),
        committer_name=entry.committer_name,
        committer_email=entry.committer_email,
        committer_date=entry.committer_date,
        committer_profile=_commit_user_to_schema(entry.committer_profile),
        html_url=entry.html_url,
        parents=entry.parents,
    )


@router.get("/github/repositories/{owner}/{repo}/commits", response_model=GitHubCommitListResponse)
def list_github_commits(
    owner: str,
    repo: str,
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
    client: Annotated[GitHubClient, Depends(get_github_client)],
    settings: Annotated[Developer4Settings, Depends(get_d4_settings)],
    sha: Annotated[str, AfterValidator(validate_github_commit_ref)] | None = Query(
        default=None, min_length=1, max_length=255
    ),
    path: Annotated[str, AfterValidator(validate_commit_path_filter)] | None = Query(
        default=None, min_length=1, max_length=1024
    ),
    page: int = Query(default=1, ge=1, le=1000),
    per_page: int = Query(default=20, ge=1, le=100),
) -> GitHubCommitListResponse:
    """List paginated commit history for an authorized GitHub repository."""
    commits, has_next, has_previous = github_commit_service.list_repository_commits(
        store,
        client,
        settings,
        user_id=current_user.id,
        owner=owner,
        repo=repo,
        sha=sha,
        path=path,
        page=page,
        per_page=per_page,
    )
    return GitHubCommitListResponse(
        items=[_commit_entry_to_schema(entry) for entry in commits],
        page=page,
        per_page=per_page,
        has_next=has_next,
        has_previous=has_previous,
        next_page=page + 1 if has_next else None,
        previous_page=page - 1 if has_previous and page > 1 else None,
        sha=sha,
        path=path,
    )


@router.get(
    "/github/repositories/{owner}/{repo}/commits/{ref:path}",
    response_model=GitHubCommitDetailResponse,
)
def get_github_commit_details(
    owner: str,
    repo: str,
    ref: Annotated[str, AfterValidator(validate_github_commit_ref)],
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
    client: Annotated[GitHubClient, Depends(get_github_client)],
    settings: Annotated[Developer4Settings, Depends(get_d4_settings)],
) -> GitHubCommitDetailResponse:
    """Retrieve individual commit details and bounded changed-file metadata."""
    detail = github_commit_service.get_repository_commit_details(
        store,
        client,
        settings,
        user_id=current_user.id,
        owner=owner,
        repo=repo,
        ref=ref,
    )
    entry = detail.commit
    return GitHubCommitDetailResponse(
        sha=entry.sha,
        short_sha=entry.short_sha,
        message=entry.message,
        author_name=entry.author_name,
        author_email=entry.author_email,
        author_date=entry.author_date,
        author_profile=_commit_user_to_schema(entry.author_profile),
        committer_name=entry.committer_name,
        committer_email=entry.committer_email,
        committer_date=entry.committer_date,
        committer_profile=_commit_user_to_schema(entry.committer_profile),
        html_url=entry.html_url,
        parents=entry.parents,
        stats=GitHubCommitStats(
            total=detail.total_changes,
            additions=detail.additions,
            deletions=detail.deletions,
        ),
        files=[
            GitHubCommitFileChange(
                filename=f.filename,
                previous_filename=f.previous_filename,
                status=f.status,
                additions=f.additions,
                deletions=f.deletions,
                changes=f.changes,
                sha=f.sha,
                patch=f.patch,
                patch_truncated=f.patch_truncated,
            )
            for f in detail.files
        ],
    )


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
