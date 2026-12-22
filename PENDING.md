# Pending Work Register

> Status values: `OPEN`, `IN_PROGRESS`, `BLOCKED`, `DONE`, `DROPPED`.
> Every item needs an owner, acceptance criteria and evidence before it can be marked DONE.

## Current baseline
- [x] `D4-001` Inspect existing repository and map frontend/backend architecture. **Owner:** Developer 4. **Status:** DONE (`MEMORY.md`, `BACKEND-INTEGRATION-PREP.md`).
- [x] `D4-002` Audit `origin/Backend` authentication, user identity, and authorization dependencies (`backend/app/routes/auth.py`, `backend/app/services/security.py`). **Owner:** Developer 4 + Developer 2. **Status:** DONE (read-only audit complete; live wiring `BLOCKED` on `origin/Backend` merge).
- [x] `D4-003` Audit `origin/Backend` project/folder/file models and APIs (`backend/app/routes/{projects,folders,files}.py`) and confirm Developer 2 vs Developer 4 ownership boundaries. **Owner:** Developer 4 + Developer 2. **Status:** DONE (audit complete; `SqlAlchemyWorkspaceRepository` binding `BLOCKED` on merge + Dev 2 approval).
- [ ] `D4-004` Agree GitHub OAuth/App ownership, callback flow, and encrypted token storage (`ADR-0005-GITHUB-INTEGRATION.md`, `Settings` GitHub env config, `backend/.env.example`, backend-handled `/github/callback` with `GitHubOAuthTransaction` single-use PKCE verification, `docs/GITHUB_OAUTH_SETUP.md`, and GitHub/crypto tests verified). **Owner:** Developer 4 + Developer 2. **Status:** BLOCKED (awaiting Dev 2 approval for `GitHubOAuthTransaction`/`GitHubConnection`/`RepositoryLink` Alembic migration, `SqlAlchemyWorkspaceRepository`, and `backend/app/main.py` router mount, plus manual GitHub OAuth App registration).
- [ ] `D4-005` Agree project/file/export/sharing API contracts with Developer 1 and Developer 2 (`API-CONTRACTS.md` documented). **Owner:** Developer 4. **Status:** BLOCKED (awaiting Dev 1 & Dev 2 sign-off).
- [x] `D4-006` Implement and unit-test repository import/push/pull, branch create/delete, commit history/details, and conflict behavior (`github_import_service.py`, `github_sync_service.py`, `github_branch_service.py`, `github_commit_service.py`, `test_github_integration.py`). **Owner:** Developer 4. **Status:** DONE (mocked HTTP & in-memory store; live DB/GitHub `BLOCKED`).
- [ ] `D4-007` Activate project sharing roles and authorization matrix in PostgreSQL (`authorization_service.py` & `sharing_service.py` implemented and tested, gated behind `rbac_enabled()`). **Owner:** Developer 4 + Developer 2. **Status:** BLOCKED (awaiting Dev 2 Alembic migration approval).
- [x] `D4-008` Implement and test ZIP export limits and path traversal protections (`file_security.py`, `export_service.py`, `exports.py`, `test_exports.py`). **Owner:** Developer 4. **Status:** DONE (unit/API tested; `main.py` router wiring pending merge).
- [x] `D4-009` Add unit/integration tests and security audit for owned features (`44` Dev 4 tests + `DEVELOPER4-SECURITY-AUDIT.md`). **Owner:** Developer 4. **Status:** DONE (for unit/mocked layer; PostgreSQL integration suite pending `origin/Backend` merge).
- [ ] `D4-010` Reconcile/merge `origin/Backend` and `origin/frontend-final`/`origin/dhairya` with team, and merge root `.gitignore` with `.gitignore.agent-tools.example`. **Owner:** Team / Developer 4. **Status:** BLOCKED (awaiting approval to merge).
- [x] `D4-011` Set up isolated Python 3.12 test environment (`/tmp/codespacce-inspect/.venv`) and verify safe baseline suites. **Owner:** Developer 4. **Status:** DONE (`TEST-ENVIRONMENT.md`).
- [ ] `D4-012` Optionally authorize MCP integrations (GitHub read-only PAT in local config; CodeRabbit sign-in) if desired. **Owner:** Developer 4 (user approval required). **Status:** OPEN.

## Rules for adding work
Use this template:

### [ID] Short task title
- **Status:** OPEN
- **Owner:**
- **Priority:** P0 / P1 / P2
- **Depends on:**
- **Scope:**
- **Acceptance criteria:**
- **Verification:**
- **Created:** YYYY-MM-DD
- **Updated:** YYYY-MM-DD

## Completed
- `D4-001` Repository inspection and multi-branch architecture mapping — Verified 2026-12-20; evidence recorded in `MEMORY.md`.
