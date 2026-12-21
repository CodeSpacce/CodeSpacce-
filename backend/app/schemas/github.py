"""Pydantic schemas for GitHub OAuth, repository discovery, import, and sync."""

from __future__ import annotations

from datetime import datetime
import re

from pydantic import BaseModel, Field, field_validator, model_validator

_BRANCH_FORBIDDEN_CHARS_RE = re.compile(r"[\x00-\x1f\x7f\\~^:?*\[\]\s]")
_COMMIT_SHA_RE = re.compile(r"^[0-9a-fA-F]{7,40}$")


def validate_github_branch_name(value: str) -> str:
    """Validate a Git branch name against git-check-ref-format and path-safety rules."""
    if not isinstance(value, str):
        raise ValueError("Branch name must be a string.")
    if not value or len(value) > 255:
        raise ValueError("Branch name must be between 1 and 255 characters.")
    if _BRANCH_FORBIDDEN_CHARS_RE.search(value):
        raise ValueError("Branch name contains invalid characters or whitespace.")
    if (
        value.startswith("/")
        or value.endswith("/")
        or value.startswith("-")
        or value.endswith(".lock")
        or value.startswith("refs/")
        or value == "HEAD"
        or ".." in value
        or "//" in value
        or "@{" in value
    ):
        raise ValueError("Invalid Git branch name.")

    for segment in value.split("/"):
        if (
            not segment
            or segment in {".", ".."}
            or segment.startswith(".")
            or segment.endswith(".")
            or segment.endswith(".lock")
        ):
            raise ValueError("Invalid Git branch name segment.")
    return value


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


class GitHubBranchCreateRequest(BaseModel):
    branch: str = Field(..., min_length=1, max_length=255)
    source_branch: str | None = Field(default=None, min_length=1, max_length=255)
    source_sha: str | None = Field(default=None, min_length=7, max_length=40)

    @field_validator("branch")
    @classmethod
    def validate_branch(cls, value: str) -> str:
        return validate_github_branch_name(value)

    @field_validator("source_branch")
    @classmethod
    def validate_source_branch(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_github_branch_name(value)

    @field_validator("source_sha")
    @classmethod
    def validate_source_sha(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not _COMMIT_SHA_RE.match(cleaned):
            raise ValueError("source_sha must be a 7 to 40 character hexadecimal commit SHA.")
        return cleaned.lower()

    @model_validator(mode="after")
    def validate_source_choice(self) -> "GitHubBranchCreateRequest":
        if self.source_branch is not None and self.source_sha is not None:
            raise ValueError("Provide either 'source_branch' or 'source_sha', not both.")
        return self


class GitHubBranchCreateResponse(BaseModel):
    name: str
    ref: str
    commit_sha: str
    protected: bool = False


class GitHubBranchDeleteResponse(BaseModel):
    deleted: bool = True
    branch: str
    repository_full_name: str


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
