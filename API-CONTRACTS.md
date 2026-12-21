# CodeSpacce — Developer 4 API Contracts & Cross-Team Integration Guide

- **Date**: 2026-12-20
- **Branch**: `developer-4`
- **Backend Base URL**: `http://localhost:8000` (Developer 2 + Developer 4)
- **Compiler Service Base URL**: `http://localhost:8001` (Developer 3, isolated `app/`)
- **Error Envelope**: `{"detail": "<message>"}` (plus optional `"conflict": {...}` on HTTP `409`)

---

## 1. Exports & Downloads (`backend/app/routes/exports.py`)
All routes require `Authorization: Bearer <access_token>` and project access (`owner`-only until Prompt 12 RBAC migration, then `viewer`+).

| Method & Path | Response | Security Headers / Status |
|---|---|---|
| `GET /projects/{project_id}/files/{file_id}/download` | Raw UTF-8 file bytes | `Content-Disposition: attachment; filename="..."`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`; `401`/`403`/`404`/`413` |
| `GET /projects/{project_id}/export` | Streaming `application/zip` (`<project>.zip`) | Same headers; `401`/`403`/`404`/`413` |
| `GET /projects/{project_id}/folders/{folder_id}/export` | Streaming `application/zip` (`<folder>.zip`) | Same headers; `401`/`403`/`404`/`413` |

---

## 2. GitHub Integration (`backend/app/routes/github.py`)
Except for `GET /github/callback` (a top-level browser redirect from GitHub authenticated by signed `HttpOnly` `github_oauth_state` cookie + one-time server-side PKCE transaction), all `/github/*` and `/projects/*/github/*` routes require an authenticated CodeSpacce user (`Authorization: Bearer <access_token>`). Project-scoped routes require `ProjectRole.OWNER` and decrypt only the caller's own `GitHubConnection`.

| Method & Path | Request / Query | Response |
|---|---|---|
| `GET /github/connect` | `?redirect_to=/dashboard` (same origin or `/` path only) | `200 {"authorization_url": "..."}` + stores server-side PKCE transaction + sets `HttpOnly` `SameSite=Lax` `github_oauth_state` cookie (`Path=/github/callback`) |
| `GET /github/callback` | `?code=...&state=...` + `github_oauth_state` cookie (no Bearer header required) | Validates signed state JWT, `state` HMAC, `user_id`, PKCE verifier, and one-time `jti` consumption -> `302 RedirectResponse` to allowlisted `redirect_to` (clears cookie); `400`/`401`/`403`/`409`/`502`/`503` (always clears cookie) |
| `GET /github/connection` | — | `200 {"connected": bool, "github_user_id", "github_login", "scopes", "connected_at", "updated_at"}` (never tokens) |
| `DELETE /github/connection` | — | `200 {"disconnected": bool}` |
| `GET /github/repositories` | `?page=1&per_page=30&q=...` | `200 {"items": [...], "page", "per_page", "has_next"}`; `401`/`429` (`Retry-After`)/`502` |
| `GET /github/repositories/{owner}/{repo}/branches` | `?page=1&per_page=30` | `200 [{"name", "commit_sha", "protected"}]` |
| `POST /github/repositories/{owner}/{repo}/branches` | `{"branch", "source_branch?", "source_sha?"}` *(mutually exclusive; defaults to repo `default_branch`)* | `201 {"name", "ref", "commit_sha", "protected": false}`; `401`/`403`/`404`/`409` (duplicate)/`422`/`429`/`502` |
| `DELETE /github/repositories/{owner}/{repo}/branches/{branch}` | Path `{branch:path}` *(supports `/` and URL-encoded `%2F`; rejects default or protected branches)* | `200 {"deleted": true, "branch", "repository_full_name"}`; `401`/`403` (default, protected, or insufficient perms)/`404`/`422`/`429`/`502` |
| `GET /github/repositories/{owner}/{repo}/commits` | `?sha=&path=&page=1&per_page=20` (`per_page` max `100`, `page >= 1`) | `200 {"items": [...], "page", "per_page", "has_next", "has_previous", "next_page", "previous_page", "sha", "path"}`; `401`/`403`/`404`/`422`/`429`/`502` |
| `GET /github/repositories/{owner}/{repo}/commits/{ref}` | Path `{ref:path}` (commit SHA, branch, tag, or `HEAD`; supports `/`) | `200 GitHubCommitDetailResponse` (`sha`, `short_sha`, `message`, `author_*`, `committer_*`, `parents`, `stats`, `files[]` with bounded `patch`); `401`/`403`/`404`/`422`/`429`/`502` |
| `POST /projects/github/import` | `{"owner", "repo", "branch?", "project_name?", "description?", "skip_binary_files": true}` | `201 {"project_id", "repository_full_name", "selected_branch", "commit_sha", "imported_files", "skipped_files"}` |
| `GET /projects/{project_id}/github/status` | — | `200 {"repository_full_name", "branch", "last_synced_sha", "remote_head_sha", "remote_changed", "local_changed_paths", "in_sync"}` |
| `POST /projects/{project_id}/github/push` | `{"commit_message", "branch?"}` | `200 {"repository_full_name", "branch", "previous_sha", "commit_sha", "files_committed"}`; `409` on non-fast-forward |
| `POST /projects/{project_id}/github/pull` | — | `200 {"repository_full_name", "branch", "previous_sha", "commit_sha", "added_files", "updated_files", "deleted_files", "skipped_files"}`; `409` with `conflict.conflicting_paths` |

### Branch Management Details (Developer 1 & Developer 4)
- **Create Branch (`POST /github/repositories/{owner}/{repo}/branches`)**
  - **Request JSON:** `{"branch": "feature/example", "source_branch": "main"}` *(or `"source_sha": "<7-to-40-hex-sha>"`, or omit both to branch from the repository's `default_branch`)*.
  - **Response (`201 Created`):** `{"name": "feature/example", "ref": "refs/heads/feature/example", "commit_sha": "<sha>", "protected": false}`.
  - **Errors:** `401` (unauthenticated or GitHub disconnected/revoked), `403` (insufficient GitHub repo permissions), `404` (repo, `source_branch`, or `source_sha` not found), `409` (branch already exists — never overwrites), `422` (invalid branch name, invalid `source_sha`, or both `source_branch` and `source_sha` provided), `429` (`Retry-After`), `502` (GitHub upstream failure).
- **Delete Branch (`DELETE /github/repositories/{owner}/{repo}/branches/{branch}`)**
  - **Path parameter:** Supports nested slash names (`feature/example` or URL-encoded `feature%2Fexample`).
  - **Default & Protected Branch Guard:** Server prohibits deleting the repository's `default_branch` (`403`) or any branch marked `protected=true` (`403`).
  - **Response (`200 OK`):** `{"deleted": true, "branch": "feature/example", "repository_full_name": "owner/repo"}`.
  - **Errors:** `401`, `403` (default branch, protected branch, or insufficient permissions), `404` (repo or branch not found), `422` (invalid branch name), `429` (`Retry-After`), `502`.
- **Frontend UI Requirements:** Branch creation form (new branch name + optional source branch selector populated from `GET .../branches`), branch deletion confirmation dialog (disabling delete on `default_branch` and `protected` branches), branch list refresh after create/delete, and toast notifications mapping `detail` on errors (`403`/`404`/`409`/`422`/`429`).

### Commit History & Commit Details (Developer 1 & Developer 4)
- **Commit History (`GET /github/repositories/{owner}/{repo}/commits`)**
  - **Query parameters:** `sha` *(optional branch name, tag, `HEAD`, or commit SHA)*, `path` *(optional repo-relative POSIX file path filter, e.g. `src/main.py`)*, `page` *(default `1`, min `1`, max `1000`)*, `per_page` *(default `20`, min `1`, max `100`)*.
  - **Pagination & Empty Repos:** Uses GitHub `Link` (`rel="next"` / `rel="prev"`) headers plus `page > 1` without unbounded loops. Empty repositories (including GitHub HTTP `409 "Git Repository is empty."`) return `200` with `items: []`, `has_next: false`, `has_previous: false`.
  - **Response (`200 OK`):**
    ```json
    {
      "items": [
        {
          "sha": "1111111111111111111111111111111111111111",
          "short_sha": "1111111",
          "message": "feat: add commit history endpoint",
          "author_name": "Dev Four",
          "author_email": "dev4@example.com",
          "author_date": "2026-12-21T10:00:00Z",
          "author_profile": {"id": 77, "login": "octo-dev4", "avatar_url": "...", "html_url": "..."},
          "committer_name": "GitHub",
          "committer_email": "noreply@github.com",
          "committer_date": "2026-12-21T10:00:00Z",
          "committer_profile": null,
          "html_url": "https://github.com/octo/demo/commit/1111111111111111111111111111111111111111",
          "parents": ["2222222222222222222222222222222222222222"]
        }
      ],
      "page": 1,
      "per_page": 20,
      "has_next": false,
      "has_previous": false,
      "next_page": null,
      "previous_page": null,
      "sha": "main",
      "path": null
    }
    ```
- **Commit Details (`GET /github/repositories/{owner}/{repo}/commits/{ref}`)**
  - **Path parameter:** `{ref:path}` accepts commit SHA, branch name (including `/`), tag, or `HEAD`.
  - **Patch safety:** Missing patches return `patch: null, patch_truncated: false`; patches exceeding `8192` chars are safely truncated with `patch_truncated: true`.
  - **Response (`200 OK`):** Includes all commit metadata fields above plus `stats: {"total", "additions", "deletions"}` and `files: [{"filename", "previous_filename", "status", "additions", "deletions", "changes", "sha", "patch", "patch_truncated"}]`.
  - **Errors:** `401` (unauthenticated or missing/revoked GitHub token), `403` (insufficient GitHub repo permissions), `404` (repository, `sha`, or commit ref not found), `422` (invalid `page`, `per_page`, `sha`, `ref`, or `path`), `429` (`Retry-After`), `502` (GitHub upstream/timeout failure).
- **Frontend UI Requirements:** Repository selector, branch selector (from `GET .../branches`), file-path filter input, paginated commit history list (`message`, `author_name`/`author_profile`, `author_date`, `short_sha`, external `html_url` link), next/previous page controls (`has_next`, `has_previous`, `next_page`, `previous_page`), and commit detail drawer/modal (`stats` + changed `files[]`).

---

## 3. Sharing & RBAC (`backend/app/routes/sharing.py`)
*(Gated behind `store.rbac_enabled()` until Developer 2 approves `ProjectMember` & `ShareLink` migration.)*

| Method & Path | Role | Request / Response |
|---|---|---|
| `POST /projects/{project_id}/members` | `OWNER` | Body `{"email", "role": "viewer" \| "editor"}` → `201 ProjectMemberResponse` |
| `GET /projects/{project_id}/members` | `VIEWER`+ | `200 list[ProjectMemberResponse]` |
| `PATCH /projects/{project_id}/members/{user_id}` | `OWNER` | Body `{"role": "viewer" \| "editor"}` → `200 ProjectMemberResponse` |
| `DELETE /projects/{project_id}/members/{user_id}` | `OWNER` | `204 No Content` |
| `POST /projects/{project_id}/share-links` | `OWNER` | Body `{"permission": "viewer" \| "editor", "expires_in_hours?", "single_use": false}` → `201 ShareLinkCreatedResponse` (includes `share_token` once) |
| `GET /projects/{project_id}/share-links` | `OWNER` | `200 list[ShareLinkResponse]` (never returns raw `share_token`) |
| `DELETE /projects/{project_id}/share-links/{link_id}` | `OWNER` | `200 ShareLinkResponse` (`revoked_at` populated) |
| `POST /share-links/redeem` | Authenticated | Body `{"token"}` → `200 {"project_id", "role", "joined"}` |

---

## 4. Optimistic Concurrency Extension (`backend/app/schemas/concurrency.py`)
- Optional fields on file updates: `expected_version: int | None` and/or `expected_updated_at: datetime | None`.
- Stale write returns `409 Conflict`: `{"detail": "File was modified concurrently.", "conflict": {"file_id", "expected_version", "current_version", "current_updated_at"}}`.

---

## 5. Coordination Summary for Teammates
- **Developer 1 (Frontend)**: Update `src/api/client.ts` to send `credentials: 'include'`, `Authorization: Bearer <token>`, and parse `detail`; align `/workspace/*` → `/projects/*`, `/auth/login` → `/auth/google/login`, and `/compiler/execute` → backend proxy/compiler `:8001`. For Connect GitHub: call `GET /github/connect` with `credentials: 'include'`, navigate via `window.location.assign(authorization_url)`, and after the backend callback redirects to `/dashboard`, restore the Bearer token via `POST /auth/refresh` (`credentials: 'include'`) and fetch `GET /github/connection`.
- **Developer 2 (Backend)**: Bind `SqlAlchemyWorkspaceRepository` (including `github_oauth_transactions`, `github_connections`, `repository_links`), wire `get_authenticated_user` / `get_workspace_store`, register `exports_router`/`github_router`/`sharing_router` + `register_developer4_exception_handlers` in `backend/app/main.py`, and review/approve Alembic migrations.
- **Developer 3 (Compiler)**: Run `app/main.py` on port `8001` isolated from `backend/app/main.py` (`8000`) so top-level `app` packages never collide.
