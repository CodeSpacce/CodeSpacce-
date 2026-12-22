# Project Memory — Verified Facts Only

> Store durable facts, not guesses or transient task notes. Include evidence paths and last-verified date. Remove stale facts when the implementation changes.

## Product
- CodeSpacce (`https://github.com/CodeSpacce/CodeSpacce-.git`) is an online coding workspace intended to support multiple programming languages, cloud saving, local downloads, GitHub integration, and project sharing.
- Developer 4 is responsible for GitHub integration, file/project management, project export/download, sharing/collaboration, and related integration tests.

## Team context
- Developer 1: frontend/UI (React + Vite + TypeScript observed on unmerged `origin/frontend-final` and `origin/dhairya`).
- Developer 2: FastAPI backend and shared infrastructure (PostgreSQL, SQLAlchemy, Alembic, auth, and initial project/folder/file APIs observed on unmerged `origin/Backend`).
- Developer 3: compiler/execution infrastructure (`app/` on `main` / `developer-4`, plus `origin/compiler-execution-engine`).
- Developer 4: GitHub integration, file/project management, export/download, sharing/collaboration, and integration tests.

## Verified technical facts
- Local branch: `developer-4` at commit `91b26b3` (same commit as `main` and `origin/main`).
- Active branch (`developer-4`) stack: Python + FastAPI (`app/main.py` — `Local Compiler Engine`) supporting `python`, `c`, `cpp`, `java` via sandboxed Docker execution (`app/services/executor.py`) and `pytest`/`TestClient` tests (`tests/test_execution_*.py`).
- Active branch (`developer-4`) has no database, no auth, no frontend, no root `.gitignore`, and no `.github/` CI/CD workflows yet.
- Unmerged `origin/Backend` (`84ea0a7`) stack: Python + FastAPI (`backend/app/main.py` — `CodingPlatform Backend`), SQLAlchemy `>=2.0,<2.1`, PostgreSQL (`psycopg`, `pg8000`), Alembic `>=1.13,<2.0`, `pydantic-settings`, `pyjwt`, `cryptography`, `pytest`, `httpx`, `backend/docker-compose.yml`. Includes `auth`, `projects`, `folders`, and `files` routes, schemas, models, and services.
- Unmerged `origin/frontend-final` (`8724045`) stack: React `^19.3.1`, TypeScript `^7.0.2`, Vite `^8.4.2`, Tailwind CSS `^4.3.5`, `react-router-dom` `^7.18.7`.
- Developer 4 workstation (Kubuntu Linux): Python `3.14.4` (`/usr/bin/python3`, no `pytest` installed in system Python), Docker (`/usr/bin/docker`), Git (`/usr/bin/git`), `uv`, Node `v24.23.0`, RTK `1.4.0` (`~/.local/bin/rtk`, telemetry disabled).

## Architecture evidence
- **Fact:** Compiler Engine API entry point exposes `/`, `/health`, `/languages`, and `POST /execute`.
  - **Evidence:** `app/main.py`, `app/routes/execution.py` (`execute_code`), `app/schemas/execution.py` (`ExecutionRequest`, `ExecutionResponse`), `app/services/executor.py` (`execute_python`, `execute_c`, `execute_cpp`, `execute_java`).
  - **Verified on:** 2026-12-20
  - **Verified by:** Developer 4 setup audit
- **Fact:** Unmerged `origin/Backend` already implements initial `auth`, `projects`, `folders`, and `files` routes and SQLAlchemy models.
  - **Evidence:** `origin/Backend:backend/app/main.py`, `origin/Backend:backend/app/routes/{auth,projects,folders,files}.py`, `origin/Backend:backend/app/models/{user,auth_session,project,folder,file}.py`.
  - **Verified on:** 2026-12-20
  - **Verified by:** Developer 4 setup audit (read-only `git ls-tree` / `git show`)
- **Fact:** Developer 4 implemented non-conflicting backend modules under `backend/app/{integrations,routes,schemas,services}/` using PEP 420 namespace packages and `WorkspaceStoreProtocol` adapters (zero duplicate ORM models, zero overlap with `origin/Backend`'s 47 files).
  - **Evidence:** `backend/app/integrations/backend_contracts.py`, `backend/app/services/{file_security,export_service,token_crypto,github_client,github_oauth_service,github_import_service,github_sync_service,authorization_service,sharing_service,concurrency_service,d4_exceptions}.py`, `backend/app/routes/{exports,github,sharing}.py`, `backend/tests/test_*.py` (`44 passed` against in-memory/mocked fixtures).
  - **Verified on:** 2026-12-20
  - **Verified by:** Developer 4 implementation run (`/tmp/codespacce-inspect/.venv`)
- **Fact:** Antigravity workspace configuration uses `.agents/rules/`, `.agents/skills/`, `.agents/workflows/`, `.agents/plugins/rtk/`, and a disabled `.agents/mcp_config.example.json`. Global `~/.gemini/config/mcp_config.json` is empty (0 bytes).
  - **Evidence:** `.agents/plugins/rtk/{plugin.json,hooks.json,rules/AGENTS.md}`, `.agents/skills/ponytail/SKILL.md`, `.agents/mcp_config.example.json`.
  - **Verified on:** 2026-12-20
  - **Verified by:** Developer 4 setup audit

- **Fact:** On `tanay` / `integration/all-developers`, `origin/Backend`, `origin/dhairya`, and `origin/compiler-execution-engine` are merged; GitHub OAuth configuration (`Settings` + `backend/.env.example` + `Developer4Settings`), backend-handled `GET /github/callback` (signed `HttpOnly` `SameSite=Lax` state cookie + single-use server-side `GitHubOAuthTransaction` PKCE verification), branch creation/deletion (`POST`/`DELETE /github/repositories/{owner}/{repo}/branches`), commit history/details (`GET /github/repositories/{owner}/{repo}/commits*`), and `docs/GITHUB_OAUTH_SETUP.md` are verified with mocked HTTP/in-memory tests, while `github_router` remains unmounted in `backend/app/main.py` pending Developer 2 approval of `GitHubOAuthTransaction`/`GitHubConnection`/`RepositoryLink` models, Alembic migration, and `SqlAlchemyWorkspaceRepository`.
  - **Evidence:** `backend/app/database/config.py`, `backend/.env.example`, `backend/app/integrations/backend_contracts.py`, `backend/app/routes/github.py`, `backend/app/services/github_oauth_service.py`, `backend/app/services/github_branch_service.py`, `backend/app/services/github_commit_service.py`, `docs/GITHUB_OAUTH_SETUP.md`, `API-CONTRACTS.md`, `backend/tests/test_github_integration.py`.
  - **Verified on:** 2026-12-21
  - **Verified by:** Developer 4 GitHub commit history & detail pass

## External integrations
- GitHub OAuth/App approach: NOT DECIDED.
- GitHub token storage/encryption: NOT DECIDED.
- Cloud/blob file storage provider (beyond PostgreSQL models on `origin/Backend`): NOT VERIFIED.
- Sharing model/roles: NOT DECIDED.
- MCP servers: Inactive (`github` example in `.agents/mcp_config.example.json` has `"disabled": true`; `coderabbit` global plugin installed, awaiting user sign-in).

## Update policy
- Do not put secrets, tokens, personal data or private user content here.
- Do not turn assumptions into facts.
- Move temporary tasks to PENDING.md and accepted technical choices to DECISIONS.md.
