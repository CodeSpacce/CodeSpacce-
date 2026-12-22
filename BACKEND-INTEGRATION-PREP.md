# Backend Integration Preparation (`developer-4` ↔ `origin/Backend`)

- **Prepared on**: 2026-12-20
- **Current branch**: `developer-4` (base setup commit `c4d1fad`)
- **Inspected backend branch**: `origin/Backend` (`84ea0a71fcedffe4a1841b59a03553ab44312603`, read-only)
- **Merge status**: **NOT MERGED** (held pending explicit user/team merge approval)

---

## 1. Existing `origin/Backend` Foundation (Read-Only Verified)

| Area | Path on `origin/Backend` | Verified Symbols & Behavior |
|---|---|---|
| **App entry** | `backend/app/main.py` | `app = FastAPI(title="CodingPlatform Backend", lifespan=lifespan)`, CORS, `/`, `/health`, `/health/db`, `_register_domain_exception_handlers(app)` |
| **Config** | `backend/app/database/config.py` | `Settings(BaseSettings)`, `get_settings()`, `resolved_database_url`, `require_jwt_secret()`, `require_google_oauth_config()` |
| **DB / Session** | `backend/app/database/{base,session}.py` | Synchronous SQLAlchemy 2.0 `engine`, `SessionLocal`, `get_db()`, `Base`, `TimestampMixin` (`created_at`, `updated_at`) |
| **Alembic** | `backend/alembic/env.py`, `backend/alembic/versions/` | Revisions `4b91f7d7ecdc` (`users`, `projects`, `folders`, `files`), `2d1ed3c9b8ee` (`auth_sessions`); imports `app.models` |
| **Models** | `backend/app/models/{user,auth_session,project,folder,file}.py` | `User(id, name, email, profile_image, google_id)`, `AuthSession(id, user_id, family_id, refresh_token_hash, expires_at, revoked_at)`, `Project(id, name, description, owner_id)`, `Folder(id, name, project_id, parent_folder_id)`, `File(id, name, file_path, language, content, project_id, folder_id)` |
| **Auth** | `backend/app/routes/auth.py`, `services/{auth_service,google_oauth,security}.py` | Google OAuth 2.0 + PKCE, Bearer JWT + rotating HttpOnly refresh cookie, `get_current_user` dependency |
| **CRUD Routes** | `backend/app/routes/{projects,folders,files}.py` | `/projects`, `/projects/{project_id}/folders`, `/projects/{project_id}/files` (`+ /move`) |
| **CRUD Services** | `backend/app/services/{project,folder,file}_service.py` | `get_owned_project(..., for_update=...)`, `_resolve_file_path`, `_sync_descendant_file_paths`, `handle_pg_integrity_error` |
| **Test Fixtures** | `backend/tests/conftest.py` | `workspace_db` (savepoint rollback), `workspace_client`, `issue_auth_headers`, `owner_headers`, `other_user_headers` |

---

## 2. Integration Contracts & Adapter Strategy

Because `origin/Backend` is not yet merged onto `developer-4`:
- Developer 4 modules live exclusively under non-conflicting paths in `backend/app/` (`integrations/`, `services/`, `schemas/`, `routes/`) and `backend/tests/`, using PEP 420 namespace packages (no `__init__.py` collisions with `origin/Backend`).
- **Zero duplicate ORM models**: Developer 4 does **not** define duplicate `Project`, `Folder`, `File`, or `User` SQLAlchemy models.
- All Developer 4 services and routers depend on typed interfaces in `backend/app/integrations/backend_contracts.py` (`ProjectRecord`, `FolderRecord`, `FileRecord`, `UserRecord`, `WorkspaceRepositoryProtocol`, `DomainException` mapping) mirroring `origin/Backend`'s exact columns, constraints, and HTTP status codes (`404`/`403`/`409`/`400`).

### Exact Binding Steps Once `origin/Backend` Merges (Requires Dev 2 Approval)
1. Merge `origin/Backend` (`git merge --no-ff origin/Backend`) — zero file conflicts with Developer 4's disjoint paths.
2. Implement `SqlAlchemyWorkspaceRepository` binding `Session` + `Project`/`Folder`/`File` + `get_owned_project` (and `GitHubOAuthTransaction` / `GitHubConnection` / `RepositoryLink` persistence).
3. Register `exports_router`, `github_router`, and `sharing_router` plus `register_developer4_exception_handlers` in `backend/app/routes/__init__.py` and `backend/app/main.py`, and bind `get_authenticated_user` / `get_workspace_store`.
4. Add `GitHubOAuthTransaction`, `GitHubConnection`, `RepositoryLink`, `ProjectMember`, and `ShareLink` ORM models to `backend/app/models/__init__.py` and apply approved Alembic migrations.

---

## 3. Migration, Authorization & Integration Risks

| Risk | Affected Areas | Mitigation | Approval Needed |
|---|---|---|---|
| **Owner-only gate** | `get_owned_project` in `project_service.py` (16 call sites across `project`, `folder`, `file` services) | Keep Exports and GitHub owner-only initially; gate `ProjectMember`/`ShareLink` RBAC activation behind Dev 2 migration approval | Developer 2 |
| **Root `app` vs `backend/app` collision** | Root Compiler Engine (`app/`) & Backend (`backend/app/`) | Never share `PYTHONPATH`; run Backend on `:8000` from `backend/` and Compiler on `:8001` from repo root | Developer 2 + Developer 3 |
| **Sync SQLAlchemy vs async routes** | All new DB-backed routes & GitHub HTTP calls | Use synchronous `def` routes + synchronous `httpx.Client` matching `origin/Backend` | Developer 2 |
| **Frontend route mismatch** | `origin/dhairya:src/api/endpoints.ts` (`/workspace/*`, `/auth/login`, `/compiler/execute`) vs Backend (`/projects/*`, `/auth/google/*`, `/execute`) | Document canonical API contracts in `API-CONTRACTS.md`; align frontend services before E2E wiring | Developer 1 + Developer 2 + Developer 3 |
| **Alembic model discovery** | `backend/alembic/env.py` requires `app.models` imports | Hold Alembic migrations until `origin/Backend` merges and Dev 2 approves revision scripts | Developer 2 |
