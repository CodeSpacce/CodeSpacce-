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
All `/github/*` and `/projects/*/github/*` routes require an authenticated CodeSpacce user (`Authorization: Bearer <access_token>`). Project-scoped routes require `ProjectRole.OWNER` and decrypt only the caller's own `GitHubConnection`.

| Method & Path | Request / Query | Response |
|---|---|---|
| `GET /github/connect` | `?redirect_to=/dashboard` (same origin or `/` path only) | `200 {"authorization_url": "..."}` + sets HttpOnly `github_oauth_state` cookie |
| `GET /github/callback` | `?code=...&state=...` + `github_oauth_state` cookie | `302 RedirectResponse` to `redirect_to` (clears cookie); `400`/`403`/`401` *(Note: requires `Authorization: Bearer` + cookie, so `GITHUB_REDIRECT_URI` in SPA deployments should target a frontend callback route that forwards `code`/`state` with `credentials: 'include'`)* |
| `GET /github/connection` | — | `200 {"connected": bool, "github_user_id", "github_login", "scopes", "connected_at", "updated_at"}` (never tokens) |
| `DELETE /github/connection` | — | `200 {"disconnected": bool}` |
| `GET /github/repositories` | `?page=1&per_page=30&q=...` | `200 {"items": [...], "page", "per_page", "has_next"}`; `401`/`429` (`Retry-After`)/`502` |
| `GET /github/repositories/{owner}/{repo}/branches` | `?page=1&per_page=30` | `200 [{"name", "commit_sha", "protected"}]` |
| `POST /projects/github/import` | `{"owner", "repo", "branch?", "project_name?", "description?", "skip_binary_files": true}` | `201 {"project_id", "repository_full_name", "selected_branch", "commit_sha", "imported_files", "skipped_files"}` |
| `GET /projects/{project_id}/github/status` | — | `200 {"repository_full_name", "branch", "last_synced_sha", "remote_head_sha", "remote_changed", "local_changed_paths", "in_sync"}` |
| `POST /projects/{project_id}/github/push` | `{"commit_message", "branch?"}` | `200 {"repository_full_name", "branch", "previous_sha", "commit_sha", "files_committed"}`; `409` on non-fast-forward |
| `POST /projects/{project_id}/github/pull` | — | `200 {"repository_full_name", "branch", "previous_sha", "commit_sha", "added_files", "updated_files", "deleted_files", "skipped_files"}`; `409` with `conflict.conflicting_paths` |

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
- **Developer 1 (Frontend)**: Update `src/api/client.ts` to send `Authorization: Bearer <token>`, `credentials: 'include'`, and parse `detail`; align `/workspace/*` → `/projects/*`, `/auth/login` → `/auth/google/login`, and `/compiler/execute` → backend proxy/compiler `:8001`.
- **Developer 2 (Backend)**: Merge `origin/Backend`, bind `SqlAlchemyWorkspaceRepository`, register `exports_router`/`github_router`/`sharing_router` in `backend/app/main.py`, and review/approve Alembic migrations for `GitHubConnection`, `RepositoryLink`, `ProjectMember`, and `ShareLink`.
- **Developer 3 (Compiler)**: Run `app/main.py` on port `8001` isolated from `backend/app/main.py` (`8000`) so top-level `app` packages never collide.
