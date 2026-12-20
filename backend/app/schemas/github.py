"""Pydantic schemas for GitHub OAuth, repository discovery, import, and sync."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field, field_validator


class GitHubConnectResponse(BaseModel):
    authorization_url: str


class GitHubConnectionStatusResponse(BaseModel):
    connected: bool
    github_user_id: int | None = None
    github_login: str | None = None
    scopes: list[str] = Field(default_factory=list)
    connected_at: datetime | None = None
    updated_at: datetime | None = None


class GitHubDisconnectResponse(BaseModel):
    disconnected: bool


class GitHubRepoSummary(BaseModel):
    id: int
    name: str
    full_name: str
    owner: str
    private: bool
    default_branch: str
    html_url: str
    description: str | None = None


class GitHubRepoListResponse(BaseModel):
    items: list[GitHubRepoSummary]
    page: int
    per_page: int
    has_next: bool


class GitHubBranchSummary(BaseModel):
    name: str
    commit_sha: str
    protected: bool = False


class GitHubImportRequest(BaseModel):
    owner: str = Field(..., min_length=1, max_length=100)
    repo: str = Field(..., min_length=1, max_length=100)
    branch: str | None = Field(default=None, min_length=1, max_length=255)
    project_name: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = None
    skip_binary_files: bool = True

    @field_validator("owner", "repo")
    @classmethod
    def validate_slug(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned or "/" in cleaned or "\\" in cleaned or ".." in cleaned:
            raise ValueError("Invalid GitHub owner or repository name.")
        return cleaned


class GitHubImportResponse(BaseModel):
    project_id: int
    repository_full_name: str
    selected_branch: str
    commit_sha: str
    imported_files: int
    skipped_files: list[str] = Field(default_factory=list)


class GitHubPushRequest(BaseModel):
    commit_message: str = Field(..., min_length=1, max_length=500)
    branch: str | None = Field(default=None, min_length=1, max_length=255)

    @field_validator("commit_message")
    @classmethod
    def validate_message(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Commit message cannot be blank.")
        return cleaned


class GitHubPushResponse(BaseModel):
    repository_full_name: str
    branch: str
    previous_sha: str | None = None
    commit_sha: str
    files_committed: int


class GitHubSyncStatusResponse(BaseModel):
    repository_full_name: str
    branch: str
    last_synced_sha: str | None = None
    remote_head_sha: str
    remote_changed: bool
    local_changed_paths: list[str] = Field(default_factory=list)
    in_sync: bool


class GitHubPullResponse(BaseModel):
    repository_full_name: str
    branch: str
    previous_sha: str | None = None
    commit_sha: str
    added_files: int
    updated_files: int
    deleted_files: int
    skipped_files: list[str] = Field(default_factory=list)
