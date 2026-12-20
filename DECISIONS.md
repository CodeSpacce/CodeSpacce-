# Architecture Decision Records (ADR) and Iteration Log

Record accepted decisions only. Proposed choices remain proposals until reviewed.

## Decision index
- ADR-0001: Documentation-first workflow — ACCEPTED.
- ADR-0002: GitHub integration architecture & import/sync policy — PROPOSED (see `ADR-0005-GITHUB-INTEGRATION.md`).
- ADR-0003: File/project storage limits & ZIP export policy — PROPOSED.
- ADR-0004: Sharing roles, hashed share links & optimistic concurrency — PROPOSED (pending Dev 2 migration).
- ADR-0005: GitHub OAuth App vs GitHub App & TokenCrypto — PROPOSED (`ADR-0005-GITHUB-INTEGRATION.md`).
- ADR-0006: Developer 4 Antigravity environment, RTK, Ponytail, and MCP governance — ACCEPTED.
- ADR-0007: Sync FastAPI + sync `httpx.Client` + Backend Adapter Pattern — ACCEPTED (for Developer 4 modules until `origin/Backend` merges).

---

## ADR-0001 — Documentation-first engineering workflow
- **Status:** ACCEPTED
- **Date:** 2026-12-20
- **Context:** Multiple developers are building frontend, backend, compiler and collaboration modules concurrently.
- **Decision:** Inspect before editing; plan and agree contracts; make small changes; test; review; update registers.
- **Consequences:** More upfront discovery, fewer duplicate systems and integration surprises.

## ADR-0002 / ADR-0005 — GitHub integration, token encryption, and safe sync
- **Status:** PROPOSED (pending Developer 2 schema/migration review & OAuth App registration)
- **Date:** 2026-12-20
- **Context and problem:** Integrate GitHub account linking, discovery, import, push, and pull without compromising Google OAuth login or leaking user credentials.
- **Decision:** Separate GitHub OAuth from Google login (`Depends(get_current_user)`), encrypt tokens at rest via `Fernet`/`MultiFernet` (`TokenCrypto`), use GitHub REST + Git Data APIs via sync `httpx.Client` (no host git hooks/code execution), and enforce `409 Conflict` on divergent push/pull. Full details in `ADR-0005-GITHUB-INTEGRATION.md`.
- **Security/privacy implications:** Zero plaintext tokens stored or logged; collaborator isolation ensures only the connection owner can use their GitHub token.

## ADR-0003 — File storage limits, binary handling, and ZIP exports
- **Status:** PROPOSED (pending Developer 1 & Developer 2 confirmation)
- **Date:** 2026-12-20
- **Context and problem:** `origin/Backend` stores `File.content` as PostgreSQL `Text` without size/count limits or download/ZIP endpoints.
- **Decision:** Enforce configurable caps (`MAX_FILE_CONTENT_BYTES = 1 MiB`, `MAX_FOLDER_DEPTH = 20`, `MAX_PROJECT_FILES = 500`, `MAX_EXPORT_BYTES = 25 MiB`), reject null-byte/non-UTF-8 binary payloads in `Text` storage, stream ZIP exports via `SpooledTemporaryFile`, sanitize every archive path against ZIP Slip, and set `X-Content-Type-Options: nosniff`.
- **Consequences/trade-offs:** Large binary assets cannot be stored in `Text` columns until a dedicated object-storage ADR is approved.

## ADR-0004 — Project sharing roles (`OWNER`/`EDITOR`/`VIEWER`), hashed ShareLinks, and optimistic concurrency
- **Status:** PROPOSED (blocked for live DB activation until Developer 2 approves `ProjectMember` & `ShareLink` migration)
- **Date:** 2026-12-20
- **Decision:** Model `ProjectMember` (`owner`, `editor`, `viewer`) and `ShareLink` (SHA-256 `token_hash`, expiry, revocation, optional single-use/reusable flag), enforce server-side RBAC via `get_project_with_role` / `require_project_role`, keep `GitHubConnection` owner-only, and add optional `expected_version` / `expected_updated_at` optimistic concurrency (`409 Conflict`) on file updates.
- **Security/privacy implications:** Raw share tokens shown once at creation and stored hashed; no frontend-only permission checks.

## ADR-0007 — Synchronous FastAPI + `httpx.Client` + Backend Adapter Boundary
- **Status:** ACCEPTED (Developer 4 boundary)
- **Date:** 2026-12-20
- **Context and problem:** `origin/Backend` is unmerged on `developer-4`, uses synchronous SQLAlchemy `Session`, and shares the `app` package name with root Compiler Engine.
- **Decision:** Build Developer 4 modules under non-conflicting `backend/app/` PEP 420 namespace paths using `Protocol`/DTO adapters (zero duplicate ORM models), synchronous `def` routes, and synchronous `httpx.Client`, keeping root `app/` untouched.
- **Consequences/trade-offs:** Live DB/Alembic persistence remains cleanly isolated behind adapter interfaces until `origin/Backend` merges and Developer 2 approves migrations.

## ADR-0006 — Developer 4 Antigravity environment, RTK, Ponytail, and MCP governance
- **Status:** ACCEPTED
- **Date:** 2026-12-20
- **Owners/reviewers:** Developer 4
- **Context and problem:** Setting up Developer 4's engineering environment on Kubuntu + Antigravity while preserving `main` and unmerged teammate branches (`origin/Backend`, `origin/frontend-final`, `origin/compiler-execution-engine`).
- **Decision:**
  1. Integrate `developer4-engineering-kit` files into `developer-4` and add YAML frontmatter to `.agents/skills/*/SKILL.md` plus project-specific skills (`security-review`, `integration-testing`, `database-migrations`).
  2. Install RTK (`v1.4.0`) via SHA-256-verified official installer with telemetry disabled, and initialize `.agents/plugins/rtk/` without overwriting `AGENTS.md` or `.agents/rules/`.
  3. Install only Ponytail's portable `.agents/skills/ponytail/SKILL.md` (MIT) without unsupported hooks or plugins.
  4. Keep `.agents/mcp_config.example.json` disabled and untracked/unactivated in `~/.gemini/config/mcp_config.json` until explicit user authorization and read-only credentials are provided.
  5. Defer creating a root `.gitignore` file on `developer-4` (keeping `.gitignore.agent-tools.example`) to avoid merge conflicts with `.gitignore` files already present on `origin/compiler-execution-engine` and `origin/frontend-final`.
- **Security/privacy implications:** Zero credentials committed; RTK telemetry disabled; MCP servers remain inactive until explicitly authorized.
- **Consequences/trade-offs:** GitHub MCP, PostgreSQL MCP, and CodeRabbit PR tools remain inactive until the user authorizes tokens/sign-in; `rtk` requires restarting Antigravity for hook activation.

## ADR template
### ADR-NNNN — Title
- **Status:** PROPOSED / ACCEPTED / REJECTED / SUPERSEDED
- **Date:**
- **Owners/reviewers:**
- **Context and problem:**
- **Options considered:**
- **Decision:**
- **Security/privacy implications:**
- **Consequences/trade-offs:**
- **Related tasks/PRs:**

## Iteration log
### 2026-12-20 — Developer 4 independent modules, tests, and release documentation
- **Goal:** Implement all Developer 4-owned backend modules (file security, downloads/ZIP exports, TokenCrypto, GitHub OAuth/discovery/import/push/pull, sharing/RBAC, optimistic concurrency), mocked/unit tests, security audit, and integration docs without merging `origin/Backend` or modifying other developers' files.
- **Changes:** Added `backend/app/{integrations,routes,schemas,services}/` modules (`WorkspaceStoreProtocol` adapter boundary, zero duplicate ORM models), 7 test files under `backend/tests/`, and 9 architecture/audit/release reports (`BACKEND-INTEGRATION-PREP.md`, `TEST-ENVIRONMENT.md`, `EXPORTS-IMPLEMENTATION-REPORT.md`, `ADR-0005-GITHUB-INTEGRATION.md`, `DEVELOPER4-SECURITY-AUDIT.md`, `API-CONTRACTS.md`, `SECURITY-CHECKLIST.md`, `RELEASE-READINESS.md`, `DEVELOPER4-COMPLETION-REPORT.md`).
- **Tests and evidence:** `(cd backend && pytest tests/)`: `44 passed` (`InMemoryWorkspaceStore` + `httpx.MockTransport`). Root `(pytest tests/test_execution_route.py tests/test_execution_validation.py -k "not test_missing_stdin_uses_default_value")`: `16 passed, 1 deselected`. PostgreSQL/Alembic and Docker compiler tests not run (blocked on merge & approval).
- **Decision references:** ADR-0001 through ADR-0007.
- **Risks / follow-ups:** Live DB adapter (`SqlAlchemyWorkspaceRepository`), Alembic migrations, `main.py` router wiring, and live GitHub OAuth App testing remain blocked pending `origin/Backend` merge and Developer 1/2/3 approvals.

### 2026-12-20 — Developer 4 engineering setup and repository audit
- **Goal:** Establish Developer 4's Antigravity configuration, skills, RTK/Ponytail tooling, MCP safety posture, and verified repository memory on branch `developer-4`.
- **Changes:** Merged engineering kit; added Antigravity frontmatter to 4 kit skills; added `security-review`, `integration-testing`, and `database-migrations` skills; installed RTK `1.4.0` (`.agents/plugins/rtk/`); staged Ponytail portable skill (`.agents/skills/ponytail/SKILL.md`); updated `AGENTS.md`, `MEMORY.md`, `PENDING.md`, `PLANNING.md`, `DECISIONS.md`, and `WORKFLOWS.md`.
- **Tests and evidence:** Verified `git status`, `git branch`, skill frontmatter/JSON validity, RTK version (`1.4.0`) and plugin files. `pytest` not run (not installed in system Python 3.14; no application source files modified).
- **Decision references:** ADR-0001, ADR-0006.
- **Risks / follow-ups:** `origin/Backend` and `origin/frontend-final` are unmerged into `main`/`developer-4`; Python `.venv` with `pytest` and explicit MCP authorizations remain pending.
