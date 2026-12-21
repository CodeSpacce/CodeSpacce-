"""Synchronous httpx GitHub REST & Git Data API client.

Uses ``httpx.Client`` inside synchronous FastAPI routes so it aligns with
``origin/Backend``'s synchronous SQLAlchemy ``Session`` architecture.
"""

from __future__ import annotations

import base64
from dataclasses import dataclass
import re
import time
from typing import Any
from urllib.parse import quote

import httpx

from app.integrations.backend_contracts import Developer4Settings
from app.services.d4_exceptions import (
    ConfigurationError,
    PermissionDeniedError,
    RateLimitExceededError,
    ResourceConflictError,
    ResourceNotFoundError,
    UnauthorizedError,
    UpstreamServiceError,
    ValidationFailedError,
)

_SAFE_SEGMENT_RE = re.compile(r"^[A-Za-z0-9._-]+$")
MAX_COMMIT_PATCH_CHARS = 8192


class _EmptyRepositoryError(ResourceConflictError):
    """Internal signal for GitHub's HTTP 409 empty-repository response."""


@dataclass(slots=True)
class GitHubTokenPayload:
    access_token: str
    token_type: str
    scopes: list[str]


@dataclass(slots=True)
class GitHubAccount:
    id: int
    login: str


@dataclass(slots=True)
class GitHubRepository:
    id: int
    name: str
    full_name: str
    owner: str
    private: bool
    default_branch: str
    html_url: str
    description: str | None
    permissions: dict[str, bool] | None = None


@dataclass(slots=True)
class GitHubBranch:
    name: str
    commit_sha: str
    protected: bool


@dataclass(slots=True)
class GitHubTreeEntry:
    path: str
    mode: str
    entry_type: str  # "blob", "tree", "commit"
    sha: str
    size: int


@dataclass(slots=True)
class GitHubCommitUserProfile:
    id: int | None
    login: str
    avatar_url: str | None
    html_url: str | None


@dataclass(slots=True)
class GitHubCommitEntry:
    sha: str
    short_sha: str
    message: str
    author_name: str | None
    author_email: str | None
    author_date: str | None
    author_profile: GitHubCommitUserProfile | None
    committer_name: str | None
    committer_email: str | None
    committer_date: str | None
    committer_profile: GitHubCommitUserProfile | None
    html_url: str
    parents: list[str]


@dataclass(slots=True)
class GitHubCommitFileDiff:
    filename: str
    previous_filename: str | None
    status: str
    additions: int
    deletions: int
    changes: int
    sha: str | None
    patch: str | None
    patch_truncated: bool


@dataclass(slots=True)
class GitHubCommitDetail:
    commit: GitHubCommitEntry
    total_changes: int
    additions: int
    deletions: int
    files: list[GitHubCommitFileDiff]


def _validate_owner_repo(owner: str, repo: str) -> tuple[str, str]:
    o = owner.strip()
    r = repo.strip()
    if not _SAFE_SEGMENT_RE.match(o) or not _SAFE_SEGMENT_RE.match(r) or o in {".", ".."} or r in {".", ".."}:
        raise ValidationFailedError("Invalid GitHub repository owner or name.")
    return o, r


def _parse_link_has_next(link_header: str | None) -> bool:
    return bool(link_header and 'rel="next"' in link_header)


def _parse_link_has_prev(link_header: str | None) -> bool:
    return bool(link_header and 'rel="prev"' in link_header)


def _parse_commit_user_profile(raw: Any) -> GitHubCommitUserProfile | None:
    if not isinstance(raw, dict):
        return None
    login = raw.get("login")
    if not login:
        return None
    raw_id = raw.get("id")
    return GitHubCommitUserProfile(
        id=int(raw_id) if raw_id is not None else None,
        login=str(login),
        avatar_url=str(raw["avatar_url"]) if raw.get("avatar_url") else None,
        html_url=str(raw["html_url"]) if raw.get("html_url") else None,
    )


def _parse_commit_entry(item: dict[str, Any]) -> GitHubCommitEntry:
    sha = str(item.get("sha", ""))
    commit_data = item.get("commit") if isinstance(item.get("commit"), dict) else {}
    author_data = commit_data.get("author") if isinstance(commit_data.get("author"), dict) else {}
    committer_data = (
        commit_data.get("committer") if isinstance(commit_data.get("committer"), dict) else {}
    )
    raw_parents = item.get("parents") if isinstance(item.get("parents"), list) else []
    parents = [str(p["sha"]) for p in raw_parents if isinstance(p, dict) and p.get("sha")]
    return GitHubCommitEntry(
        sha=sha,
        short_sha=sha[:7],
        message=str(commit_data.get("message") or ""),
        author_name=str(author_data["name"]) if author_data.get("name") is not None else None,
        author_email=str(author_data["email"]) if author_data.get("email") is not None else None,
        author_date=str(author_data["date"]) if author_data.get("date") is not None else None,
        author_profile=_parse_commit_user_profile(item.get("author")),
        committer_name=(
            str(committer_data["name"]) if committer_data.get("name") is not None else None
        ),
        committer_email=(
            str(committer_data["email"]) if committer_data.get("email") is not None else None
        ),
        committer_date=(
            str(committer_data["date"]) if committer_data.get("date") is not None else None
        ),
        committer_profile=_parse_commit_user_profile(item.get("committer")),
        html_url=str(item.get("html_url") or ""),
        parents=parents,
    )


class GitHubClient:
    """Bounded-retry, rate-limit-aware synchronous GitHub API wrapper."""

    def __init__(
        self,
        settings: Developer4Settings,
        *,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._settings = settings
        self._transport = transport

    def _new_client(self, base_url: str) -> httpx.Client:
        return httpx.Client(
            base_url=base_url.rstrip("/"),
            timeout=self._settings.github_api_timeout_seconds,
            transport=self._transport,
        )

    def _request_json(
        self,
        method: str,
        path: str,
        *,
        token: str | None = None,
        base_url: str | None = None,
        params: dict[str, Any] | None = None,
        json_body: dict[str, Any] | None = None,
        data: dict[str, Any] | None = None,
        extra_headers: dict[str, str] | None = None,
    ) -> tuple[Any, httpx.Headers]:
        target_base = base_url or self._settings.github_api_base_url
        headers: dict[str, str] = {
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "CodeSpacce-Backend/1.0",
        }
        if token is not None:
            headers["Authorization"] = f"Bearer {token}"
        if extra_headers:
            headers.update(extra_headers)

        attempts = self._settings.github_max_retries + 1
        last_exc: Exception | None = None

        for attempt in range(attempts):
            try:
                with self._new_client(target_base) as client:
                    response = client.request(
                        method,
                        path,
                        headers=headers,
                        params=params,
                        json=json_body,
                        data=data,
                    )
            except httpx.RequestError as exc:
                last_exc = exc
                if attempt + 1 < attempts:
                    time.sleep(0.05 * (attempt + 1))
                    continue
                raise UpstreamServiceError("Unable to reach GitHub service.") from exc

            if response.status_code in {502, 503, 504} and attempt + 1 < attempts:
                time.sleep(0.05 * (attempt + 1))
                continue

            if response.status_code >= 400:
                self._raise_mapped_error(response)

            if response.status_code == 204 or not response.content:
                return None, response.headers
            try:
                return response.json(), response.headers
            except ValueError as exc:
                raise UpstreamServiceError("GitHub API returned non-JSON response.") from exc

        raise UpstreamServiceError("GitHub request failed after retries.") from last_exc

    @staticmethod
    def _raise_mapped_error(response: httpx.Response) -> None:
        status_code = response.status_code
        retry_after_raw = response.headers.get("Retry-After")
        retry_after = int(retry_after_raw) if retry_after_raw and retry_after_raw.isdigit() else None
        remaining = response.headers.get("X-RateLimit-Remaining")

        if status_code == 401:
            raise UnauthorizedError("GitHub access token is invalid or has been revoked.")
        if status_code == 429 or (status_code == 403 and remaining == "0"):
            raise RateLimitExceededError(
                "GitHub API rate limit exceeded. Please try again later.",
                retry_after=retry_after,
            )
        if status_code == 403:
            raise PermissionDeniedError("GitHub denied permission for this operation.")
        if status_code == 404:
            raise ResourceNotFoundError("GitHub repository, branch, or resource not found.")
        if status_code in {409, 422}:
            if status_code == 409:
                try:
                    payload = response.json()
                except ValueError:
                    payload = None
                if isinstance(payload, dict) and "git repository is empty" in str(
                    payload.get("message", "")
                ).lower():
                    raise _EmptyRepositoryError("GitHub repository has no commits yet.")
            raise ResourceConflictError(
                "GitHub rejected update due to non-fast-forward or reference conflict."
            )
        raise UpstreamServiceError(f"GitHub API returned unexpected status {status_code}.")

    def exchange_code_for_token(
        self,
        *,
        code: str,
        redirect_uri: str,
        code_verifier: str,
    ) -> GitHubTokenPayload:
        if not code.strip() or not code_verifier.strip():
            raise ValidationFailedError("Missing GitHub authorization code or PKCE verifier.")
        try:
            client_id, client_secret, _default_redirect = self._settings.require_github_oauth()
        except ValueError as exc:
            raise ConfigurationError(str(exc)) from exc
        payload, _headers = self._request_json(
            "POST",
            "/login/oauth/access_token",
            base_url=self._settings.github_oauth_base_url,
            data={
                "client_id": client_id,
                "client_secret": client_secret,
                "code": code,
                "redirect_uri": redirect_uri,
                "code_verifier": code_verifier,
            },
            extra_headers={"Accept": "application/json"},
        )
        access_token = (
            str(payload.get("access_token") or "").strip()
            if isinstance(payload, dict)
            else ""
        )
        if not access_token:
            error_desc = payload.get("error_description") if isinstance(payload, dict) else None
            error_code = payload.get("error") if isinstance(payload, dict) else None
            if isinstance(error_desc, str) and error_desc.strip():
                raise UnauthorizedError(error_desc.strip()[:200])
            if isinstance(error_code, str) and error_code.strip():
                raise UnauthorizedError(
                    f"GitHub OAuth token exchange failed ({error_code.strip()[:60]})."
                )
            raise UnauthorizedError("GitHub OAuth token exchange failed.")
        raw_scope = payload.get("scope", "")
        scopes = [s.strip() for s in str(raw_scope).replace(",", " ").split() if s.strip()]
        return GitHubTokenPayload(
            access_token=access_token,
            token_type=str(payload.get("token_type", "bearer")),
            scopes=scopes,
        )

    def get_authenticated_user(self, token: str) -> GitHubAccount:
        payload, _headers = self._request_json("GET", "/user", token=token)
        return GitHubAccount(id=int(payload["id"]), login=str(payload["login"]))

    def list_repositories(
        self,
        token: str,
        *,
        page: int = 1,
        per_page: int = 30,
        query: str | None = None,
    ) -> tuple[list[GitHubRepository], bool]:
        if query and query.strip():
            account = self.get_authenticated_user(token)
            search_q = f"{query.strip()} user:{account.login}"
            payload, headers = self._request_json(
                "GET",
                "/search/repositories",
                token=token,
                params={"q": search_q, "page": page, "per_page": per_page, "sort": "updated"},
            )
            raw_items = payload.get("items", []) if isinstance(payload, dict) else []
        else:
            payload, headers = self._request_json(
                "GET",
                "/user/repos",
                token=token,
                params={
                    "page": page,
                    "per_page": per_page,
                    "sort": "updated",
                    "affiliation": "owner,collaborator,organization_member",
                },
            )
            raw_items = payload if isinstance(payload, list) else []

        repos = [
            GitHubRepository(
                id=int(item["id"]),
                name=str(item["name"]),
                full_name=str(item["full_name"]),
                owner=str(item["owner"]["login"]),
                private=bool(item.get("private", False)),
                default_branch=str(item.get("default_branch", "main")),
                html_url=str(item.get("html_url", "")),
                description=item.get("description"),
            )
            for item in raw_items
        ]
        return repos, _parse_link_has_next(headers.get("Link"))

    def get_repository(self, token: str, owner: str, repo: str) -> GitHubRepository:
        o, r = _validate_owner_repo(owner, repo)
        item, _headers = self._request_json("GET", f"/repos/{o}/{r}", token=token)
        raw_perms = item.get("permissions")
        permissions = (
            {str(k): bool(v) for k, v in raw_perms.items()}
            if isinstance(raw_perms, dict)
            else None
        )
        return GitHubRepository(
            id=int(item["id"]),
            name=str(item["name"]),
            full_name=str(item["full_name"]),
            owner=str(item["owner"]["login"]),
            private=bool(item.get("private", False)),
            default_branch=str(item.get("default_branch", "main")),
            html_url=str(item.get("html_url", "")),
            description=item.get("description"),
            permissions=permissions,
        )

    def list_branches(
        self,
        token: str,
        owner: str,
        repo: str,
        *,
        page: int = 1,
        per_page: int = 30,
    ) -> list[GitHubBranch]:
        o, r = _validate_owner_repo(owner, repo)
        payload, _headers = self._request_json(
            "GET",
            f"/repos/{o}/{r}/branches",
            token=token,
            params={"page": page, "per_page": per_page},
        )
        return [
            GitHubBranch(
                name=str(item["name"]),
                commit_sha=str(item["commit"]["sha"]),
                protected=bool(item.get("protected", False)),
            )
            for item in payload
        ]

    def get_branch(self, token: str, owner: str, repo: str, branch: str) -> GitHubBranch:
        o, r = _validate_owner_repo(owner, repo)
        encoded_branch = quote(branch, safe="/")
        payload, _headers = self._request_json(
            "GET",
            f"/repos/{o}/{r}/branches/{encoded_branch}",
            token=token,
        )
        return GitHubBranch(
            name=str(payload.get("name") or branch),
            commit_sha=str(payload["commit"]["sha"]),
            protected=bool(payload.get("protected", False)),
        )

    def get_branch_head_sha(self, token: str, owner: str, repo: str, branch: str) -> str:
        return self.get_branch(token, owner, repo, branch).commit_sha

    def get_commit_sha(self, token: str, owner: str, repo: str, commit_sha: str) -> str:
        o, r = _validate_owner_repo(owner, repo)
        try:
            payload, _headers = self._request_json(
                "GET",
                f"/repos/{o}/{r}/commits/{quote(commit_sha, safe='')}",
                token=token,
            )
        except ResourceConflictError as exc:
            raise ResourceNotFoundError("GitHub source commit not found.") from exc
        return str(payload["sha"])

    def create_branch(
        self,
        token: str,
        owner: str,
        repo: str,
        *,
        branch: str,
        sha: str,
    ) -> GitHubBranch:
        o, r = _validate_owner_repo(owner, repo)
        payload, _headers = self._request_json(
            "POST",
            f"/repos/{o}/{r}/git/refs",
            token=token,
            json_body={"ref": f"refs/heads/{branch}", "sha": sha},
        )
        obj = payload.get("object", {}) if isinstance(payload, dict) else {}
        return GitHubBranch(
            name=branch,
            commit_sha=str(obj.get("sha") or sha),
            protected=False,
        )

    def delete_branch(
        self,
        token: str,
        owner: str,
        repo: str,
        *,
        branch: str,
    ) -> None:
        o, r = _validate_owner_repo(owner, repo)
        encoded_branch = quote(branch, safe="/")
        self._request_json(
            "DELETE",
            f"/repos/{o}/{r}/git/refs/heads/{encoded_branch}",
            token=token,
        )

    def list_commits(
        self,
        token: str,
        owner: str,
        repo: str,
        *,
        sha: str | None = None,
        path: str | None = None,
        page: int = 1,
        per_page: int = 20,
    ) -> tuple[list[GitHubCommitEntry], bool, bool]:
        o, r = _validate_owner_repo(owner, repo)
        params: dict[str, Any] = {"page": page, "per_page": per_page}
        if sha is not None:
            params["sha"] = sha
        if path is not None:
            params["path"] = path

        try:
            payload, headers = self._request_json(
                "GET",
                f"/repos/{o}/{r}/commits",
                token=token,
                params=params,
            )
        except _EmptyRepositoryError:
            return [], False, False
        except ResourceConflictError as exc:
            raise ResourceNotFoundError("GitHub repository or commit reference not found.") from exc

        raw_items = payload if isinstance(payload, list) else []
        commits = [_parse_commit_entry(item) for item in raw_items if isinstance(item, dict)]
        link_header = headers.get("Link")
        has_next = _parse_link_has_next(link_header)
        has_previous = _parse_link_has_prev(link_header) or page > 1
        return commits, has_next, has_previous

    def get_commit(
        self,
        token: str,
        owner: str,
        repo: str,
        ref: str,
    ) -> GitHubCommitDetail:
        o, r = _validate_owner_repo(owner, repo)
        encoded_ref = quote(ref, safe="/")
        try:
            payload, _headers = self._request_json(
                "GET",
                f"/repos/{o}/{r}/commits/{encoded_ref}",
                token=token,
            )
        except ResourceConflictError as exc:
            raise ResourceNotFoundError("GitHub repository or commit not found.") from exc

        if not isinstance(payload, dict):
            raise UpstreamServiceError("GitHub API returned unexpected commit payload.")

        commit_entry = _parse_commit_entry(payload)
        raw_files = payload.get("files") if isinstance(payload.get("files"), list) else []
        files: list[GitHubCommitFileDiff] = []
        for file_item in raw_files:
            if not isinstance(file_item, dict):
                continue
            raw_patch = file_item.get("patch")
            patch_truncated = False
            patch_text: str | None = None
            if isinstance(raw_patch, str):
                if len(raw_patch) > MAX_COMMIT_PATCH_CHARS:
                    patch_text = raw_patch[:MAX_COMMIT_PATCH_CHARS]
                    patch_truncated = True
                else:
                    patch_text = raw_patch
            files.append(
                GitHubCommitFileDiff(
                    filename=str(file_item.get("filename") or ""),
                    previous_filename=(
                        str(file_item["previous_filename"])
                        if file_item.get("previous_filename")
                        else None
                    ),
                    status=str(file_item.get("status") or "modified"),
                    additions=int(file_item.get("additions") or 0),
                    deletions=int(file_item.get("deletions") or 0),
                    changes=int(file_item.get("changes") or 0),
                    sha=str(file_item["sha"]) if file_item.get("sha") else None,
                    patch=patch_text,
                    patch_truncated=patch_truncated,
                )
            )

        raw_stats = payload.get("stats") if isinstance(payload.get("stats"), dict) else None
        if raw_stats is not None:
            additions = int(raw_stats.get("additions") or 0)
            deletions = int(raw_stats.get("deletions") or 0)
            total_changes = int(raw_stats.get("total") or (additions + deletions))
        else:
            additions = sum(f.additions for f in files)
            deletions = sum(f.deletions for f in files)
            total_changes = sum(f.changes for f in files) or (additions + deletions)

        return GitHubCommitDetail(
            commit=commit_entry,
            total_changes=total_changes,
            additions=additions,
            deletions=deletions,
            files=files,
        )

    def get_tree(
        self,
        token: str,
        owner: str,
        repo: str,
        tree_sha: str,
    ) -> tuple[list[GitHubTreeEntry], bool]:
        o, r = _validate_owner_repo(owner, repo)
        payload, _headers = self._request_json(
            "GET",
            f"/repos/{o}/{r}/git/trees/{quote(tree_sha, safe='')}",
            token=token,
            params={"recursive": "1"},
        )
        entries = [
            GitHubTreeEntry(
                path=str(item["path"]),
                mode=str(item["mode"]),
                entry_type=str(item["type"]),
                sha=str(item["sha"]),
                size=int(item.get("size", 0)),
            )
            for item in payload.get("tree", [])
        ]
        return entries, bool(payload.get("truncated", False))

    def get_blob_bytes(self, token: str, owner: str, repo: str, blob_sha: str) -> bytes:
        o, r = _validate_owner_repo(owner, repo)
        payload, _headers = self._request_json(
            "GET",
            f"/repos/{o}/{r}/git/blobs/{quote(blob_sha, safe='')}",
            token=token,
        )
        encoding = payload.get("encoding", "base64")
        raw_content = str(payload.get("content", ""))
        if encoding == "base64":
            return base64.b64decode(raw_content)
        return raw_content.encode("utf-8")

    def create_blob(self, token: str, owner: str, repo: str, content_bytes: bytes) -> str:
        o, r = _validate_owner_repo(owner, repo)
        encoded = base64.b64encode(content_bytes).decode("ascii")
        payload, _headers = self._request_json(
            "POST",
            f"/repos/{o}/{r}/git/blobs",
            token=token,
            json_body={"content": encoded, "encoding": "base64"},
        )
        return str(payload["sha"])

    def create_tree(
        self,
        token: str,
        owner: str,
        repo: str,
        tree_entries: list[dict[str, str]],
    ) -> str:
        o, r = _validate_owner_repo(owner, repo)
        payload, _headers = self._request_json(
            "POST",
            f"/repos/{o}/{r}/git/trees",
            token=token,
            json_body={"tree": tree_entries},
        )
        return str(payload["sha"])

    def create_commit(
        self,
        token: str,
        owner: str,
        repo: str,
        *,
        message: str,
        tree_sha: str,
        parents: list[str],
    ) -> str:
        o, r = _validate_owner_repo(owner, repo)
        payload, _headers = self._request_json(
            "POST",
            f"/repos/{o}/{r}/git/commits",
            token=token,
            json_body={"message": message, "tree": tree_sha, "parents": parents},
        )
        return str(payload["sha"])

    def update_ref(
        self,
        token: str,
        owner: str,
        repo: str,
        *,
        branch: str,
        commit_sha: str,
    ) -> None:
        o, r = _validate_owner_repo(owner, repo)
        encoded_branch = quote(branch, safe="/")
        self._request_json(
            "PATCH",
            f"/repos/{o}/{r}/git/refs/heads/{encoded_branch}",
            token=token,
            json_body={"sha": commit_sha, "force": False},
        )
