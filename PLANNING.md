# Developer 4 — Engineering Plan

## Mission
Deliver secure, reliable GitHub integration, project/file management, project export and collaboration features that integrate with the existing coding-platform architecture.

## Constraints and assumptions
- Verified branch state: `developer-4` (`91b26b3`, matching `origin/main`) currently contains only the Compiler Engine (`app/`).
- Unmerged teammate branches exist on `origin`: `origin/Backend` (`backend/` FastAPI + PostgreSQL + SQLAlchemy + Alembic + Auth/Projects/Folders/Files) and `origin/frontend-final` / `origin/dhairya` (React 19 + TypeScript + Vite).
- Developer 2 owns shared auth/database/core backend infrastructure and has initial `projects`/`folders`/`files` APIs on `origin/Backend`. Confirm ownership and merge strategy before changing or extending those modules.
- No feature implementation begins until `origin/Backend` / `origin/frontend-final` integration, API ownership, and contracts are agreed.

## Workstreams

### W0 — Repository discovery (Baseline completed on `developer-4`; remote branch reconciliation pending)
- Inspected git status, branches, remotes, top-level tree, `app/`, `tests/`, and `README.md`.
- Mapped unmerged remote branch manifests (`origin/Backend`, `origin/frontend-final`, `origin/compiler-execution-engine`) read-only.
- Recorded file-path evidence in `MEMORY.md`.
**Remaining W0 exit:** inspect `origin/Backend` auth/projects/folders/files implementations in detail once reconciled/merged, and review architecture map with team so no duplicate systems are built.

### W1 — Contracts and domain design
- Define Project, File/Folder, GitHubConnection, RepositoryLink, Share, Membership/Invitation concepts only if not already present.
- Define resource ownership and role matrix.
- Agree REST endpoints, payloads, errors, pagination and sync semantics.
**Exit:** reviewed API contract and accepted decision records.

### W2 — File/project management
- Create/list/read/update/delete files and folders according to existing storage design.
- Validate paths, names, size, encoding and MIME handling.
- Enforce owner/member permissions server-side.
- Add safe download and ZIP export with archive limits and path traversal defence.
**Exit:** tests cover normal, invalid, unauthorized, missing, conflict and oversized cases.

### W3 — GitHub integration
- Choose OAuth App or GitHub App only after requirements review.
- Request least-privilege scopes/permissions.
- Store tokens encrypted using the project's approved secret/key-management design.
- Support connection lifecycle, repository listing/import, branch selection, status, commit/push/pull as approved.
- Handle rate limits, revoked tokens, upstream outages, non-fast-forward updates and merge conflicts.
**Exit:** end-to-end sandbox/test-account flow with no token leakage.

### W4 — Sharing/collaboration
- Define roles (initial proposal: owner, editor, viewer) and explicit permissions.
- Use unguessable share identifiers; support expiry/revocation if required.
- Check authorization on every API request and download.
- Define concurrent-edit and conflict behaviour; do not imply real-time co-editing unless implemented.
**Exit:** permission matrix tests and revocation tests pass.

### W5 — Integration and release
- Coordinate UI contract with Developer 1.
- Coordinate identity/storage contract with Developer 2.
- Coordinate code/project execution handoff with Developer 3.
- Add audit events, metrics and operational documentation.
**Exit:** staging acceptance checklist passed.

## Prioritization
P0: repository discovery, auth/storage ownership, authorization model, API contracts.
P1: file/project operations, download/export, GitHub connection/import.
P2: push/pull/branch workflows, sharing/invitations, advanced collaboration.

## Definition of Ready
- User story and acceptance criteria exist.
- Ownership and dependencies are known.
- Relevant existing code and tests have been inspected.
- API/data changes are reviewed by affected developers.
- Security/privacy implications are identified.

## Definition of Done
- Implementation matches accepted contract.
- Tests cover success and failure/security cases.
- Lint/type checks pass.
- Diff contains no unrelated changes or secrets.
- Docs/registers are updated.
- Reviewer and integration owner sign off.

---

## Project Tracking Status

- **Current implementation status:** `IN PROGRESS (Independent Developer 4 modules & mocked/unit suites complete; DB migrations, live router wiring & origin/Backend merge BLOCKED pending approvals)`
- **Current branch:** `developer-4`
- **Latest setup commit:** `c4d1fad` (`chore: establish developer 4 engineering environment`)
- **Completed setup & audit prompts:** Setup Prompts 1–10 (including 9A)
- **Outstanding approvals and integration dependencies:**
  - **User approvals:** Approving `git merge --no-ff origin/Backend` into `developer-4`, creating a local dev `.venv`, starting `postgres:16-alpine` via `backend/docker-compose.yml`, running `alembic upgrade head` on dev DB, and providing local GitHub OAuth credentials when ready.
  - **Developer 2 approvals:** Confirming `origin/Backend` integration, refactoring `get_owned_project` for RBAC in Implementation Prompt 12, updating `backend/app/main.py`, `backend/app/routes/__init__.py`, `backend/app/models/__init__.py`, `backend/app/database/config.py`, `backend/.env.example`, and approving new Alembic migrations.
  - **Developer 1 coordination:** Reconciling frontend `src/api/endpoints.ts` (`/workspace/*` vs `/projects/*`, `/auth/login` vs `/auth/google/*`, `/compiler/execute` vs `/execute`, `message` vs `detail` errors) and agreeing export/GitHub/sharing UI contracts.
  - **Developer 3 coordination:** Confirming Compiler Engine (`app/main.py`) runs on port `8001` isolated from Backend (`backend/app/main.py` on port `8000`) with HTTP forwarding, and keeping root `app/` and `backend/app/` Python namespaces separated.

---

## Completed Setup & Audit Prompts (1–10)

> Completed strictly ahead of product feature implementation; zero application code has been modified.

- **Setup Prompt 1:** Inspected repository (`91b26b3`), engineering setup, remote branch manifests, and drafted initial roadmap.
- **Setup Prompt 2:** Audited team branch ancestry (`origin/Backend` clean descendant; `origin/frontend-final` & `origin/dhairya` unrelated history) and integration order.
- **Setup Prompt 3:** Completed read-only Backend & API contract audit (`origin/Backend` at `84ea0a7`, `origin/dhairya` at `6559f92`).
- **Setup Prompt 4:** Verified Kubuntu Python `3.12.15` / `uv` / Docker readiness and identified root `app/` vs `backend/app/` namespace collision.
- **Setup Prompt 5:** Created isolated `/tmp/codespacce-inspect/.venv` (Python `3.12.15`) and verified 45 backend packages (`pip check` clean).
- **Setup Prompt 6:** Classified 76 tests (35 compiler, 41 backend); executed 23 safe no-DB/no-Docker baseline tests (`16` compiler + `7` backend passed).
- **Setup Prompt 7:** Prepared `origin/Backend` merge & rollback plan (`INTEGRATION-READINESS-REPORT.md`).
- **Setup Prompt 8:** Completed feature feasibility & API contract audit for downloads/ZIP, GitHub, and sharing/RBAC (`FEATURE-FEASIBILITY-REPORT.md`).
- **Setup Prompts 9 & 9A:** Sanitized `MEMORY.md` path and committed the 29 Developer 4 setup files in `c4d1fad` (no push).
- **Setup Prompt 10:** Reviewed unstaged `PLANNING.md` roadmap and identified structural/dependency corrections implemented below.

---

## 16-Prompt Implementation Roadmap

> **Architectural & Concurrency Guardrails for All Stages:**
> - **Package Isolation:** Root `app/` (Compiler Engine, port `8001`) and `backend/app/` (Platform Backend, port `8000`) share the top-level Python package name `app`. Always execute Backend commands/tests from `backend/` (`PYTHONPATH=.`) and Compiler commands/tests from repo root (`PYTHONPATH=.`) — never put both on `PYTHONPATH` simultaneously.
> - **Synchronous Execution Model:** `origin/Backend` uses synchronous SQLAlchemy `Session` (`backend/app/database/session.py`) and synchronous FastAPI `def` routes. All new routes touching DB sessions and outbound GitHub HTTP calls must use synchronous `def` routes + synchronous `httpx.Client` (unless an isolated async architecture is explicitly approved by Developer 2).
> - **RBAC Gate:** Viewer and editor access **MUST NOT** be enabled until **Implementation Prompt 12** (`ProjectMember`, `ShareLink`, Alembic migration, and `authorization_service`) is complete. Earlier stages (Prompts 4–11) must enforce `get_owned_project` (owner-only).

### Implementation Prompt 1 — Backend Integration and Merge Readiness
- **Objective:** Commit finalized `PLANNING.md` (with approval) and cleanly integrate `origin/Backend` (`84ea0a7`) into `developer-4` without conflicts or loss of setup files.
- **Prerequisites:** User approval to commit `PLANNING.md` and merge `origin/Backend`; Developer 2 awareness/approval of integrating `origin/Backend`.
- **Files expected to change:** `PLANNING.md` (committed separately first), followed by merging the 47 existing files under `backend/` from `origin/Backend`.
- **Developer ownership boundaries:** Preserves Developer 2's `backend/` implementation and Developer 3's root `app/` & `tests/` untouched; Developer 4 owns only the merge execution on `developer-4`.
- **Implementation instructions:** Commit `PLANNING.md`, record pre-merge SHA, run `git merge --no-ff origin/Backend -m "chore: integrate origin/Backend into developer-4"`, verify `app/` and `tests/` remain unmodified, and confirm root `app/` vs `backend/app/` separation.
- **Security requirements:** Do not copy or commit `.env` files; keep `backend/.env.example` as template only; verify no secrets or unintended files entered the merge commit.
- **Tests to execute:** Verify `git diff --check`, confirm `app/` compiler route unit tests (`tests/test_execution_route.py`) still pass from repo root.
- **Acceptance criteria:** `developer-4` contains `backend/` (`47` files from `origin/Backend`) with zero merge conflicts and zero regressions to `app/` or `.agents/`.
- **Rollback considerations:** Before push: `git reset --hard <pre-merge-commit-sha>`; after push: `git revert -m 1 <merge-commit-sha>`.
- **Completion report requirements:** Merge commit SHA, pre-merge SHA, file count added, verification of untouched `app/`/`.agents/`, and test results.

### Implementation Prompt 2 — Python Environment, PostgreSQL, and Backend Baseline
- **Objective:** Establish the local dev PostgreSQL 16 database, isolated Python 3.12 test environment, Alembic baseline migration, and green baseline run of Developer 2's `backend/tests/` and Developer 3's `tests/`.
- **Prerequisites:** Implementation Prompt 1 complete; user approval to create local `.env` (untracked), start `postgres:16-alpine` via `backend/docker-compose.yml`, and run `alembic upgrade head` on local dev DB.
- **Files expected to change:** No tracked source files (creates untracked `backend/.env` and untracked `.venv` or uses `/tmp/codespacce-inspect/.venv`); optionally updates `MEMORY.md` with baseline evidence.
- **Developer ownership boundaries:** Read/run Developer 2's `backend/docker-compose.yml`, `alembic`, and `backend/tests/`; do not edit Developer 2 or Developer 3 code.
- **Implementation instructions:** Copy `backend/.env.example` to untracked `backend/.env` with local dev secrets, start `postgres:16-alpine`, run `alembic upgrade head` from `backend/`, and execute backend and compiler test suites in separate `PYTHONPATH` runs.
- **Security requirements:** Never commit `backend/.env` or local JWT/DB credentials; confirm `.gitignore` coverage (`backend/.gitignore`) prevents tracking `.env` or `.venv`.
- **Tests to execute:** `(cd backend && PYTHONPATH=. pytest -v tests/)` (all 41 backend tests) and `PYTHONPATH=. pytest -v tests/test_execution_route.py` (separate root run).
- **Acceptance criteria:** Local PostgreSQL healthy, Alembic at head (`2d1ed3c9b8ee`), and all 41 `backend/tests/` + safe compiler baseline tests pass with zero modifications to existing code.
- **Rollback considerations:** `docker compose -f backend/docker-compose.yml down -v` resets local dev DB cleanly without touching Git.
- **Completion report requirements:** Exact commands run, Alembic `current` revision, exact `pytest` pass/fail counts for `backend/tests/` and `tests/`, and confirmation `.env` is untracked.

### Implementation Prompt 3 — API Contract and Authorization Architecture Review
- **Objective:** Finalize and document agreed API contracts and architectural decisions across Developers 1, 2, 3, and 4 before writing feature code.
- **Prerequisites:** Implementation Prompt 2 passing; Developer 1, 2, and 3 coordination responses.
- **Files expected to change:** `DECISIONS.md` (draft/accepted ADRs), `MEMORY.md`, `PENDING.md` (no application code edits yet).
- **Developer ownership boundaries:** Coordinate with Developer 1 (`/projects` vs `/workspace/project`, download/GitHub/sharing endpoints, error shape `detail` vs `message`), Developer 2 (schema/migration ownership, `get_owned_project` future refactor boundary), and Developer 3 (port `8001` compiler HTTP bridge).
- **Implementation instructions:** Document the exact REST endpoint specs, sync SQLAlchemy + sync `httpx.Client` architecture, binary-file policy (text-only vs rejection/base64), file/archive size caps, and owner-only enforcement rule prior to Prompt 12.
- **Security requirements:** Confirm code execution remains isolated on Developer 3's Docker compiler service; confirm GitHub auth stays strictly separate from Google OAuth login identity.
- **Tests to execute:** N/A (architecture/contract milestone; validate Markdown and `git diff --check`).
- **Acceptance criteria:** Written contract decisions in `DECISIONS.md` covering Exports, GitHub, RBAC (`ADR-0002`–`ADR-0005`), and cross-service ports (`8000` vs `8001`).
- **Rollback considerations:** Revert documentation edits with `git checkout -- DECISIONS.md MEMORY.md PENDING.md`.
- **Completion report requirements:** Summary of agreed contracts, unresolved developer sign-offs, and exact `DECISIONS.md` ADR statuses.

### Implementation Prompt 4 — File/Folder Security and Validation
- **Objective:** Harden path/name validation, enforce file content size limits and binary/null-byte protections, and add safe project/folder read helpers needed by IDE workspace and export/import.
- **Prerequisites:** Implementation Prompt 3; Developer 2 approval to extend `backend/app/schemas/{file,folder}.py`, `backend/app/services/{file_service,folder_service}.py`, and `backend/app/database/config.py`.
- **Files expected to change:** `backend/app/database/config.py`, `backend/.env.example`, `backend/app/schemas/{file,folder}.py`, `backend/app/services/{file_service,folder_service}.py`, `backend/tests/test_file_validation_security.py`.
- **Developer ownership boundaries:** Coordinate changes to Developer 2's `schemas`/`services` and keep existing CRUD signatures backward-compatible; owner-only `get_owned_project` remains enforced.
- **Implementation instructions:** Enforce configurable max file content bytes (e.g., `MAX_FILE_CONTENT_BYTES`), folder nesting depth limit, strict POSIX relative path checks, and explicit rejection of null bytes / non-UTF-8 binary payloads in `Text` storage.
- **Security requirements:** Treat all filenames, paths, and file contents as untrusted; prevent path traversal (`..`, `/`, `\`), excessive nesting DoS, and oversized DB payload writes.
- **Tests to execute:** Existing `backend/tests/test_{files,folders,projects,concurrency}.py` plus new tests in `backend/tests/test_file_validation_security.py`.
- **Acceptance criteria:** Oversized files, deep/circular folders, and traversal/null-byte payloads return `400`/`413`/`422`; all existing Developer 2 tests remain green.
- **Rollback considerations:** Revert feature commit or patch on `developer-4`; zero DB migrations involved.
- **Completion report requirements:** Validated limits implemented, exact `pytest` pass/fail counts, security cases tested, and code review summary.

### Implementation Prompt 5 — Single-File Downloads and Streaming ZIP Exports
- **Objective:** Implement authenticated single-file download and streaming project/folder ZIP export early (zero DB migrations required, owner-only access until Implementation Prompt 12).
- **Prerequisites:** Implementation Prompt 4; Developer 2 approval to register `exports_router` in `backend/app/main.py` and `backend/app/routes/__init__.py`; Developer 1 agreement on download URLs.
- **Files expected to change:** `backend/app/main.py`, `backend/app/routes/__init__.py`, `backend/app/routes/exports.py`, `backend/app/services/export_service.py`, `backend/app/schemas/export.py`, `backend/app/database/config.py`, `backend/.env.example`, `backend/tests/test_exports.py`.
- **Developer ownership boundaries:** Developer 4 owns `export_service`, `routes/exports.py`, and `test_exports.py`; Developer 2 reviews router registration in `main.py` and `routes/__init__.py`.
- **Implementation instructions:** Build `GET /projects/{project_id}/files/{file_id}/download` and `GET /projects/{project_id}/export` (optional `?folder_id=`) using synchronous `def` routes + `StreamingResponse` + `SpooledTemporaryFile` + `zipfile.ZipFile`. Preserve nested folder paths, handle empty projects (`0` files → valid empty ZIP) and empty folders (optional directory entry), and enforce `get_owned_project` (owner-only until Prompt 12).
- **Security requirements:** Enforce server-side auth & ownership before reading any file; re-sanitize every archive entry path (no leading `/`, `\`, `..`, null bytes, or symlinks); sanitize `Content-Disposition` filename; set `X-Content-Type-Options: nosniff` and `Cache-Control: no-store`; enforce max archive byte size and file count limits (`413`/`400`).
- **Tests to execute:** `backend/tests/test_exports.py` (single file, nested ZIP structure, duplicate filenames in separate dirs, empty project/folder, traversal defense, size/count caps, `401`/`403`/`404`) + regression `test_{files,folders,projects}.py`.
- **Acceptance criteria:** Valid ZIP archives stream cleanly, empty projects/folders behave deterministically, unauthorized users get `401`/`403`, and **feature checkpoint code review passes**.
- **Rollback considerations:** Remove `exports_router` registration and export module files cleanly; no database rollback needed.
- **Completion report requirements:** Endpoints added, archive limits, exact `pytest` counts, security review findings, and confirmation of owner-only enforcement.

### Implementation Prompt 6 — GitHub Integration Architecture and Encrypted Token Storage
- **Objective:** Implement `GitHubConnection` and `RepositoryLink` SQLAlchemy models, Alembic migration, `Settings` secrets/config, and authenticated `TokenCrypto` encryption service.
- **Prerequisites:** Implementation Prompt 5 reviewed; accepted `ADR-0002` & `ADR-0005` (OAuth App vs GitHub App); **Developer 2 approval** on new models, `models/__init__.py`, `config.py`, and Alembic migration.
- **Files expected to change:** `backend/app/models/__init__.py`, `backend/app/models/github_connection.py`, `backend/app/models/repository_link.py`, `backend/alembic/versions/<rev>_add_github_tables.py`, `backend/app/services/token_crypto.py`, `backend/app/database/config.py`, `backend/.env.example`, `backend/tests/test_token_crypto.py`.
- **Developer ownership boundaries:** Developer 4 authors models, encryption helper, and migration; Developer 2 reviews/approves schema, `models/__init__.py`, `config.py`, and migration revision chain.
- **Implementation instructions:** Add `GitHubConnection` (unique per `user_id`, encrypted `access_token_encrypted`, optional `refresh_token_encrypted`, `github_user_id`, `github_login`, `scopes`) and `RepositoryLink` (unique per `project_id`, `repo_full_name`, `branch`, `last_synced_commit_sha`). Implement `TokenCrypto` using `cryptography.fernet.Fernet` keyed by `GITHUB_TOKEN_ENCRYPTION_KEY`.
- **Security requirements:** Never store plaintext tokens; never include encrypted/plaintext token fields in Pydantic response schemas or `__repr__`/logs; validate encryption key explicitly via `Settings.require_github_config()`.
- **Tests to execute:** `backend/tests/test_token_crypto.py` (encrypt/decrypt round-trip, wrong-key failure, missing-key failure) + `alembic upgrade head` & `downgrade -1` + `upgrade head` on dev DB + `test_database_foundation.py`.
- **Acceptance criteria:** Reversible Alembic migration verified on local dev DB; tokens encrypted at rest; zero token exposure in repr/schemas.
- **Rollback considerations:** Run `(cd backend && alembic downgrade -1)` before reverting model/migration files.
- **Completion report requirements:** Migration revision ID, model schemas, `alembic` upgrade/downgrade evidence, and `pytest` results.

### Implementation Prompt 7 — GitHub OAuth Connection and Disconnection
- **Objective:** Implement authenticated GitHub OAuth connect, callback, connection status, and disconnect endpoints cleanly separated from Google login identity.
- **Prerequisites:** Implementation Prompt 6; Developer 2 approval to register `github_router` in `backend/app/main.py` and `backend/app/routes/__init__.py`.
- **Files expected to change:** `backend/app/main.py`, `backend/app/routes/__init__.py`, `backend/app/routes/github.py`, `backend/app/schemas/github.py`, `backend/app/services/github_oauth_service.py`, `backend/tests/test_github_oauth.py`.
- **Developer ownership boundaries:** Developer 4 owns `github.py` routes/services; Developer 2 approves `main.py` / `routes/__init__.py` registration and reuse of `security.py` state-signing conventions.
- **Implementation instructions:** Implement synchronous `def` routes + sync `httpx.Client`: `GET /github/connect` (authenticated via `Depends(get_current_user)`, binds signed CSRF state cookie to `current_user.id`), `GET /github/callback` (verifies `current_user` + state cookie, exchanges code, stores encrypted token), `GET /github/connection`, and `DELETE /github/connection`.
- **Security requirements:** Require `get_current_user` so GitHub OAuth cannot log into or hijack CodeSpacce accounts; request least-privilege scopes; bind state cookie to `user_id` and validate origin/redirect; never log OAuth codes or tokens.
- **Tests to execute:** `backend/tests/test_github_oauth.py` (mocked `httpx` token exchange, tampered/expired state `400`, cross-user state mismatch `403`, unauthenticated `401`, disconnect cleanup).
- **Acceptance criteria:** Full mocked connect/status/disconnect lifecycle passes; no token leaks in response bodies or logs.
- **Rollback considerations:** Unregister `github_router` in `main.py`/`routes/__init__.py` and revert OAuth module files.
- **Completion report requirements:** Endpoints implemented, OAuth scopes enforced, mocked `pytest` pass/fail counts, and security checks.

### Implementation Prompt 8 — Repository and Branch Discovery
- **Objective:** Implement synchronous `httpx.Client` GitHub REST wrapper and endpoints to list the authenticated user's authorized repositories and branches.
- **Prerequisites:** Implementation Prompt 7.
- **Files expected to change:** `backend/app/services/github_client.py`, `backend/app/routes/github.py`, `backend/app/schemas/github.py`, `backend/tests/test_github_discovery.py`.
- **Developer ownership boundaries:** Developer 4 owns GitHub client and routes; coordinate pagination/response fields with Developer 1.
- **Implementation instructions:** Add `GET /github/repositories` (`page`, `per_page`) and `GET /github/repositories/{owner}/{repo}/branches` using sync `httpx.Client` with explicit timeouts, bounded retries/backoff on transient `5xx`, pagination headers, and structured error mapping (`401` revoked token, `403`/`429` rate limit with `Retry-After`, `404`, `502`/`503` upstream unavailable).
- **Security requirements:** Decrypt caller's own `GitHubConnection` only; sanitize `owner`/`repo` path segments; strip `Authorization` headers from any logged exception messages.
- **Tests to execute:** `backend/tests/test_github_discovery.py` (mocked pagination, `429` rate-limit mapping, revoked token `401`, timeout/`502` handling, invalid repo name `422`, unlinked user error).
- **Acceptance criteria:** Reliable pagination and error mapping under mocked upstream faults with zero token leakage.
- **Rollback considerations:** Revert `github_client.py` and discovery route handlers.
- **Completion report requirements:** Endpoints, error mappings, exact mocked `pytest` counts, and timeouts/retry parameters.

### Implementation Prompt 9 — Secure Transactional Repository Import
- **Objective:** Import a selected GitHub repository/branch into a new or target owned CodeSpacce `Project` safely and transactionally without executing repository content on the API host.
- **Prerequisites:** Implementation Prompts 4, 6, and 8.
- **Files expected to change:** `backend/app/services/github_import_service.py`, `backend/app/routes/github.py`, `backend/app/schemas/github.py`, `backend/app/database/config.py`, `backend/.env.example`, `backend/tests/test_github_import.py`.
- **Developer ownership boundaries:** Developer 4 owns import service; reuses Developer 2's `Project`, `Folder`, `File` models and `file_service._resolve_file_path`; owner-only (`get_owned_project`) until Prompt 12.
- **Implementation instructions:** Implement `POST /projects/github/import` (and `POST /projects/{project_id}/github/link`) fetching repo archive/tree via sync `httpx.Client`, parsing safely in memory/spooled temp without invoking `git` hooks or shell commands on repo contents, creating `Project` + `Folder` + `File` + `RepositoryLink` (`last_synced_commit_sha`) inside a single DB transaction (rollback on error). Apply agreed binary-file policy (skip with warning or reject per ADR-0002), empty-folder policy, and max repo size / file count limits.
- **Security requirements:** Strictly forbid executing any repository script/hook on the API host; reject symlinks, `..`, absolute paths, null bytes, and oversized trees/blobs; isolate caller's `GitHubConnection` from collaborators.
- **Tests to execute:** `backend/tests/test_github_import.py` (nested folder import, symlink/traversal rejection, binary/oversized file handling, DB rollback on mid-import failure, `401`/`403`/`429`) + regression `test_{files,folders,projects}.py`.
- **Acceptance criteria:** Transactional import succeeds cleanly, unsafe archives/paths fail cleanly with rollback, and **GitHub import code review checkpoint passes**.
- **Rollback considerations:** DB transaction rolls back automatically on import failure; revert import route/service if needed.
- **Completion report requirements:** Binary/limit policies enforced, exact `pytest` counts, and rollback verification.

### Implementation Prompt 10 — GitHub Commit and Push
- **Objective:** Implement owner-authenticated commit & push from a linked CodeSpacce `Project` to GitHub using GitHub Git Data API with fast-forward conflict detection.
- **Prerequisites:** Implementation Prompt 9.
- **Files expected to change:** `backend/app/services/github_sync_service.py`, `backend/app/routes/github.py`, `backend/app/schemas/github.py`, `backend/tests/test_github_push.py`.
- **Developer ownership boundaries:** Developer 4 owns sync service; uses `get_owned_project(..., for_update=True)` so only the project owner using their own `GitHubConnection` can push.
- **Implementation instructions:** Implement `POST /projects/{project_id}/github/push` with commit message validation. Acquire project row lock, read current `Folder`/`File` snapshot, verify remote branch HEAD SHA matches `RepositoryLink.last_synced_commit_sha` (returning `409 Conflict` on divergence — never force-push), create blobs/tree/commit via GitHub Git Data API (`httpx.Client`), update branch ref, and persist new `last_synced_commit_sha`.
- **Security requirements:** Owner-only authorization; never expose caller's GitHub token; reject force-push; validate commit message and ref names.
- **Tests to execute:** `backend/tests/test_github_push.py` (clean commit/push, non-fast-forward `409`, no-change detection, revoked token `401`, permission denied `403`, rate limit `429`).
- **Acceptance criteria:** Clean pushes update `last_synced_commit_sha` atomically; divergent remote refs reliably return `409 Conflict`.
- **Rollback considerations:** Revert sync service/route; no schema changes required.
- **Completion report requirements:** Git Data API flow verified, conflict scenarios tested, and `pytest` counts.

### Implementation Prompt 11 — GitHub Pull and Synchronization
- **Objective:** Implement sync status inspection and idempotent pull/sync from the linked GitHub branch into the owned `Project` with explicit divergence conflict reporting.
- **Prerequisites:** Implementation Prompts 9 and 10.
- **Files expected to change:** `backend/app/services/github_sync_service.py`, `backend/app/routes/github.py`, `backend/app/schemas/github.py`, `backend/tests/test_github_sync.py`.
- **Developer ownership boundaries:** Developer 4 owns sync service; coordinates UI status/conflict display with Developer 1.
- **Implementation instructions:** Implement `GET /projects/{project_id}/github/status` and `POST /projects/{project_id}/github/pull`. Compare remote HEAD SHA vs `last_synced_commit_sha` and local file `updated_at` / content hashes; apply clean fast-forward pulls transactionally (handling added, modified, and deleted remote files + folder cleanup) and return `409 Conflict` with conflicting file paths if local unpushed edits conflict with remote changes.
- **Security requirements:** Same traversal, symlink, binary, and size guards as Prompt 9; never overwrite unpushed local edits silently; owner-only until explicit team decision otherwise.
- **Tests to execute:** `backend/tests/test_github_sync.py` (idempotent no-op pull, fast-forward add/update/delete, local+remote divergent `409` conflict, traversal/oversized upstream file rejection) + **GitHub feature checkpoint code review**.
- **Acceptance criteria:** Pulls are idempotent and atomic; conflicts surface deterministically; full GitHub suite passes.
- **Rollback considerations:** Revert pull/status endpoints; transactions protect DB state on failed pulls.
- **Completion report requirements:** Status/pull schemas, conflict detection logic, exact `pytest` results, and GitHub feature checkpoint review outcome.

### Implementation Prompt 12 — `ProjectMember`, `ShareLink`, Migrations, and RBAC
- **Objective:** Implement `ProjectMember` and `ShareLink` models, Alembic migration, and role-aware `authorization_service`, **enabling `viewer`/`editor` access for the first time**.
- **Prerequisites:** Implementation Prompt 5 (Exports) & Prompt 11 (GitHub) stable; accepted `ADR-0004`; **Developer 2 approval** on new models, `models/__init__.py`, Alembic migration, and refactoring `get_owned_project` across `project_service.py`, `folder_service.py`, `file_service.py`, and `export_service.py`.
- **Files expected to change:** `backend/app/models/__init__.py`, `backend/app/models/project_member.py`, `backend/app/models/share_link.py`, `backend/alembic/versions/<rev>_add_sharing_tables.py`, `backend/app/services/authorization_service.py`, `backend/app/services/{project_service,folder_service,file_service,export_service}.py`, `backend/tests/test_rbac_authorization.py`.
- **Developer ownership boundaries:** Shared Developer 4 + Developer 2 milestone — requires explicit Developer 2 sign-off before modifying `project_service.py`, `folder_service.py`, and `file_service.py`.
- **Implementation instructions:** Add `ProjectMember` (`project_id`, `user_id`, `role`: `owner|editor|viewer`, unique `(project_id, user_id)`) and `ShareLink` (`project_id`, `token_hash` SHA-256 unique, `role`: `viewer|editor`, `expires_at`, `revoked_at`, `created_by`). Implement `get_project_with_role(db, project_id, user_id, min_role, for_update=False)` checking `Project.owner_id` (always `owner`) or `ProjectMember.role`. Update `list_user_projects` to include shared projects while preserving `get_owned_project` as `min_role="owner"` for project deletion, collaborator management, and GitHub operations.
- **Security requirements:** Enforce roles server-side on every project/folder/file/export endpoint; prevent IDOR across child `folder_id`/`file_id` lookups; keep `GitHubConnection` owner-only and inaccessible to collaborators; never store raw `ShareLink` tokens.
- **Tests to execute:** `backend/tests/test_rbac_authorization.py` (owner/editor/viewer/non-member matrix across view, create/edit, delete, export, GitHub push/pull, delete project) + full regression of Developer 2's `test_{projects,folders,files,concurrency,database_foundation}.py` + `alembic upgrade/downgrade/upgrade`.
- **Acceptance criteria:** All existing owner tests pass unchanged; `viewer` cannot mutate files (`403`); `editor` cannot delete project, manage members, or use owner's GitHub token (`403`).
- **Rollback considerations:** Run `(cd backend && alembic downgrade -1)` and revert `authorization_service` refactor commits.
- **Completion report requirements:** Migration ID, role matrix test results, regression test counts, and Developer 2 review confirmation.

### Implementation Prompt 13 — Sharing Invitations, Links, Permissions, and Revocation
- **Objective:** Implement REST endpoints for inviting/listing/updating/removing project members and creating/listing/revoking/redeeming share links.
- **Prerequisites:** Implementation Prompt 12 complete and verified; Developer 2 approval to register `sharing_router` in `backend/app/main.py` and `backend/app/routes/__init__.py`; Developer 1 contract coordination.
- **Files expected to change:** `backend/app/main.py`, `backend/app/routes/__init__.py`, `backend/app/routes/sharing.py`, `backend/app/schemas/sharing.py`, `backend/app/services/sharing_service.py`, `backend/tests/test_sharing.py`.
- **Developer ownership boundaries:** Developer 4 owns `sharing.py` routes/services; Developer 2 reviews `main.py` & `routes/__init__.py`; Developer 1 aligns share UI payloads.
- **Implementation instructions:** Add owner-protected endpoints for member management (`POST/GET/PATCH/DELETE /projects/{project_id}/members*`) and share links (`POST/GET/DELETE /projects/{project_id}/share-links*`), plus authenticated `POST /share-links/redeem` (creating/updating `ProjectMember` transactionally using hashed `secrets.token_urlsafe(32)`).
- **Security requirements:** Return raw share token **only once** at creation; reject expired or revoked tokens; prevent self-escalation or removing/demoting the project owner; avoid leaking project names/existence to unauthorized users.
- **Tests to execute:** `backend/tests/test_sharing.py` (invite by user/email, role update, revocation, link creation/redemption, expired/revoked link rejection, privilege-escalation attempts, non-owner share attempt `403`) + **Sharing feature checkpoint code review**.
- **Acceptance criteria:** End-to-end member and share-link lifecycle verified; privilege-escalation and revocation tests pass; code review passed.
- **Rollback considerations:** Unregister `sharing_router` and revert sharing service/route files.
- **Completion report requirements:** Endpoints added, token security verification, exact `pytest` counts, and sharing checkpoint review outcome.

### Implementation Prompt 14 — Concurrency and Conflict Protection
- **Objective:** Add optimistic concurrency checks for collaborative file edits and verify transaction locking across concurrent exports, edits, and GitHub syncs.
- **Prerequisites:** Implementation Prompt 13; Developer 1 & Developer 2 agreement on optimistic concurrency contract (`expected_updated_at` vs integer `version` column).
- **Files expected to change:** `backend/app/schemas/file.py`, `backend/app/services/file_service.py`, `backend/app/routes/files.py` (plus `backend/app/models/file.py` & Alembic migration only if integer `version` is approved over `updated_at`), `backend/tests/test_developer4_concurrency.py`.
- **Developer ownership boundaries:** Developer 4 proposes and tests; Developer 2 approves edits to `file_service.py`/`files.py`; Developer 1 updates IDE save payload when ready (keep field optional during transition to avoid breaking existing clients).
- **Implementation instructions:** Add optional `expected_updated_at` (or `expected_version`) validation inside `file_service.update_file` under `with_for_update()`, returning `409 Conflict` when stale. Document explicit collaboration semantics (optimistic save conflict detection; no unimplemented WebSocket/CRDT real-time co-editing).
- **Security requirements:** Enforce `editor`+ authorization before revealing current file conflict metadata; prevent race-condition overwrites between collaborators or concurrent GitHub syncs.
- **Tests to execute:** `backend/tests/test_developer4_concurrency.py` (stale edit `409`, matching version update `200`, concurrent collaborator edit + export serialization) + `test_concurrency.py` + `test_files.py`.
- **Acceptance criteria:** Concurrent stale edits fail safely with `409 Conflict`; existing clients without the optional concurrency field remain backward-compatible.
- **Rollback considerations:** Revert concurrency check (and `alembic downgrade -1` if a `version` column migration was added).
- **Completion report requirements:** Concurrency mechanism chosen, backward-compatibility check, exact `pytest` counts, and residual concurrency risks.

### Implementation Prompt 15 — Comprehensive Integration Tests and Security Audit
- **Objective:** Build cross-feature Developer 4 E2E integration tests, run the complete backend and compiler test suites (separately), and execute a full security & OpenAPI contract audit.
- **Prerequisites:** Implementation Prompts 1–14 complete.
- **Files expected to change:** `backend/tests/test_developer4_e2e.py`, plus any fixes discovered during security/regression review.
- **Developer ownership boundaries:** Developer 4 owns `test_developer4_e2e.py`; any fix touching Developer 2/3 files requires their review; coordinate Developer 3 compiler bridge verification if integrated.
- **Implementation instructions:** Test full user journeys (`create project → import GitHub repo → invite collaborator → collaborator edits & downloads ZIP → owner pushes to GitHub → revoke collaborator`). Run full security review (`security-review` skill) for IDOR, token leakage, ZIP traversal, secret exposure, and sync/async safety; verify OpenAPI schema accuracy.
- **Security requirements:** Zero skipped security assertions; zero tokens/secrets in logs, responses, or tracked files; confirm no arbitrary repository code execution on API host.
- **Tests to execute:** `(cd backend && PYTHONPATH=. pytest -v tests/)` (all Dev 2 + Dev 4 suites) and `PYTHONPATH=. pytest -v tests/` (Dev 3 compiler suite from repo root, separately).
- **Acceptance criteria:** 100% pass rate across all backend & compiler tests, clean `git diff --check`, and zero unresolved critical/high security findings.
- **Rollback considerations:** Address defects in focused commits before proceeding to Prompt 16.
- **Completion report requirements:** Full `pytest` pass/fail/skip counts per suite, OpenAPI verification, security audit findings, and any remaining low-severity risks.

### Implementation Prompt 16 — Final Integration, Documentation, and Release Readiness Report
- **Objective:** Finalize all project registers (`MEMORY.md`, `PENDING.md`, `DECISIONS.md`, `WORKFLOWS.md`), document final API contracts for Developers 1/2/3, prepare the deployment/migration checklist, and verify PR readiness.
- **Prerequisites:** Implementation Prompt 15 passing with zero open security blockers.
- **Files expected to change:** `MEMORY.md`, `PENDING.md`, `DECISIONS.md`, `PLANNING.md`, plus API/release notes (no unreviewed feature code edits).
- **Developer ownership boundaries:** Developer 4 updates Developer 4 registers and produces API handoff notes for Developers 1, 2, and 3; do not push or merge to `main` without explicit team/user approval.
- **Implementation instructions:** Mark verified `D4-*` items `DONE` in `PENDING.md`, record final architecture evidence in `MEMORY.md` and `DECISIONS.md`, inspect full `git diff main...developer-4`, verify `.env.example` and Alembic `heads` cleanliness, and produce staging/deployment checklist (per `.agents/workflows/deploy.md`).
- **Security requirements:** Final secret scan across entire branch diff, confirm `.env` and local credentials remain untracked, and confirm least-privilege production checklist.
- **Tests to execute:** Final re-run of `(cd backend && PYTHONPATH=. pytest -v tests/)` and root `PYTHONPATH=. pytest -v tests/test_execution_route.py` after final documentation edits.
- **Acceptance criteria:** Clean `git status`, passing final test verification, accurate registers, and complete release/PR readiness report ready for team review.
- **Rollback considerations:** Follow documented `alembic downgrade` / `git revert` steps in release checklist if staging deployment fails.
- **Completion report requirements:** Complete PR diff summary, final test evidence, Alembic migration summary, staging deployment checklist, and explicit list of any deferred work.
