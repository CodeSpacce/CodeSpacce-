# Pending Work Register

> Status values: `OPEN`, `IN_PROGRESS`, `BLOCKED`, `DONE`, `DROPPED`.
> Every item needs an owner, acceptance criteria and evidence before it can be marked DONE.

## Current baseline
- [x] `D4-001` Inspect existing repository and map frontend/backend architecture. **Owner:** Developer 4. **Status:** DONE (for `developer-4` at `91b26b3` and read-only branch tree inspection of `origin/Backend`, `origin/frontend-final`, `origin/compiler-execution-engine`; detailed line-by-line audit of `origin/Backend` routes/models remains until branches are reconciled).
- [ ] `D4-002` Audit `origin/Backend` authentication, user identity, and authorization dependencies (`backend/app/routes/auth.py`, `backend/app/services/security.py`). **Owner:** Developer 4 + Developer 2. **Status:** OPEN (depends on reconciling/merging `origin/Backend` or reviewing it directly).
- [ ] `D4-003` Audit `origin/Backend` project/folder/file models and APIs (`backend/app/routes/{projects,folders,files}.py`) and confirm Developer 2 vs Developer 4 ownership boundaries. **Owner:** Developer 4 + Developer 2. **Status:** OPEN.
- [ ] `D4-004` Agree GitHub OAuth/App ownership, callback flow, and encrypted token storage. **Owner:** Developer 4 + Developer 2. **Status:** OPEN.
- [ ] `D4-005` Agree project/file/export/sharing API contracts with Developer 1 and Developer 2. **Owner:** Developer 4. **Status:** OPEN.
- [ ] `D4-006` Define repository import/push/pull and conflict behavior. **Owner:** Developer 4. **Status:** OPEN.
- [ ] `D4-007` Define project sharing roles and authorization matrix. **Owner:** Developer 4. **Status:** OPEN.
- [ ] `D4-008` Define ZIP export limits and path traversal protections. **Owner:** Developer 4. **Status:** OPEN.
- [ ] `D4-009` Add unit/integration tests and observability for owned features. **Owner:** Developer 4. **Status:** OPEN.
- [ ] `D4-010` Reconcile/merge `origin/Backend` and `origin/frontend-final` with team before starting feature work on `developer-4`, and merge root `.gitignore` with `.gitignore.agent-tools.example`. **Owner:** Team / Developer 4. **Status:** OPEN.
- [ ] `D4-011` Set up Python virtual environment (`pytest`, `fastapi`, `httpx`) on Developer 4 workstation to run test suites locally. **Owner:** Developer 4. **Status:** OPEN.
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
