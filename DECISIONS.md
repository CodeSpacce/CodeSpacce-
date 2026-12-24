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
### 2026-12-21 — GitHub commit history and commit detail endpoints
- **Goal:** Implement paginated, filterable GitHub commit history (`GET /github/repositories/{owner}/{repo}/commits`) and individual commit details (`GET /github/repositories/{owner}/{repo}/commits/{ref:path}`) using existing Developer 4 auth, encryption, and `GitHubClient` patterns.
- **Changes:** Added `validate_github_commit_ref`, `validate_commit_path_filter`, and commit list/detail Pydantic schemas in `backend/app/schemas/github.py`; added `_EmptyRepositoryError`, `list_commits` (handling empty-repo `409`, `Link` pagination, and `sha`/`path` filtering), and `get_commit` (bounded 8192-char patch truncation and missing metadata/422-SHA handling) in `backend/app/services/github_client.py`; added `backend/app/services/github_commit_service.py`; mounted `GET` commit history and detail routes in `backend/app/routes/github.py`; added unit/security tests in `backend/tests/test_github_integration.py`; updated `API-CONTRACTS.md`, `PENDING.md`, `MEMORY.md`, and `DECISIONS.md`.
- **Tests and evidence:** `(backend\.venv\Scripts\python.exe -m compileall -q app)` passed; `pytest` ran Developer 4 and non-DB backend suites (mocked GitHub API + `InMemoryWorkspaceStore`). Live DB/GitHub verification remains blocked on Developer 2 ORM/migration/router mount and manual OAuth App registration.
- **Decision references:** ADR-0005, ADR-0007.
- **Risks / follow-ups:** `github_router` remains unmounted in `backend/app/main.py` pending Developer 2 DB/migration approval; Developer 1 needs to wire commit history/detail UI components.

### 2026-12-21 — GitHub branch creation and deletion endpoints
- **Goal:** Implement secure GitHub branch creation (`POST /github/repositories/{owner}/{repo}/branches`) and branch deletion (`DELETE /github/repositories/{owner}/{repo}/branches/{branch:path}`) matching existing Developer 4 conventions.
- **Changes:** Added `validate_github_branch_name` and `GitHubBranchCreateRequest`/`GitHubBranchCreateResponse`/`GitHubBranchDeleteResponse` in `backend/app/schemas/github.py`; added `GitHubRepository.permissions`, `get_branch`, `get_commit_sha`, `create_branch`, and `delete_branch` in `backend/app/services/github_client.py`; added `backend/app/services/github_branch_service.py`; mounted `POST`/`DELETE` branch routes in `backend/app/routes/github.py`; added branch creation and deletion unit/security tests in `backend/tests/test_github_integration.py`; updated `API-CONTRACTS.md` and `PENDING.md`.
- **Tests and evidence:** `(backend\.venv\Scripts\python.exe -m compileall -q app)` and `pytest` across all Developer 4 and non-DB backend suites (mocked GitHub API + `InMemoryWorkspaceStore`). Live DB/GitHub verification remains blocked on Developer 2 ORM/migration/router mount and manual OAuth App registration.
- **Decision references:** ADR-0005, ADR-0007.
- **Risks / follow-ups:** `github_router` remains unmounted in `backend/app/main.py` pending Developer 2 DB/migration approval; Developer 1 needs to wire branch create/delete UI components.

### 2026-12-21 — Backend-handled GitHub OAuth callback, server-side PKCE transaction, and setup docs
- **Goal:** Complete GitHub OAuth configuration and fix `GET /github/callback` so top-level browser redirects from GitHub authenticate securely via signed `HttpOnly` state cookie + single-use server-side PKCE transaction without requiring an `Authorization: Bearer` header.
- **Changes:** Added GitHub OAuth & Fernet encryption fields/validators to `backend/app/database/config.py` (`Settings`) and `backend/.env.example`; aligned `Developer4Settings` (`env_file`, cookie attributes, `from_app_settings`); added `GitHubOAuthTransactionDTO` + single-use transaction methods to `WorkspaceStoreProtocol` and `InMemoryWorkspaceStore`; updated `github_oauth_service.py` and `routes/github.py` so `GET /github/connect` persists server-side `code_verifier` and sets an `HttpOnly` `SameSite=Lax` cookie (`Path=/github/callback`) while `GET /github/callback` validates signed state JWT, `state` HMAC, `user_id`, PKCE verifier/challenge, and one-time `jti` consumption without `Bearer`; hardened error mappings (`503` `ConfigurationError`, `401` `TokenDecryptionError`, `409` duplicate `github_user_id`, terminal cookie cleanup); updated `docs/GITHUB_OAUTH_SETUP.md`, `API-CONTRACTS.md`, `ADR-0005-GITHUB-INTEGRATION.md`, `BACKEND-INTEGRATION-PREP.md`, and `backend/tests/test_github_integration.py`.
- **Tests and evidence:** `(backend\.venv\Scripts\python.exe -m compileall -q app)` passed; `pytest` ran 54 unit/mocked/non-DB backend tests (`54 passed`, including `48` Developer 4 tests and `6` non-DB settings/app tests). DB-backed tests, Alembic migrations, `main.py` router mounting, frontend Connect GitHub UI wiring, and live GitHub OAuth remain deferred pending Developer 2 DB review, Developer 1 frontend wiring, and manual OAuth App registration.
- **Decision references:** ADR-0001, ADR-0002, ADR-0005, ADR-0007.
- **Risks / follow-ups:** `github_router` is not yet mounted in `backend/app/main.py` and `GitHubOAuthTransaction`/`GitHubConnection`/`RepositoryLink` ORM models + Alembic migration + `SqlAlchemyWorkspaceRepository` await Developer 2 approval; Developer 1 frontend needs `credentials: 'include'` + `GET /github/connect` -> `window.location.assign(authorization_url)` + post-redirect `POST /auth/refresh` & `GET /github/connection` wiring.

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

## ADR-0008 — Developer 3 Compiler Completion, Queue/Debugging Architecture, Phase 8A Hardening, and Backend Proxy Integration
- **Status:** ACCEPTED
- **Date:** 2026-12-24
- **Owners/reviewers:** Developer 3
- **Context and problem:** Complete Developer 3 sections (`4.A–4.J`), resolve Phase 8A security findings (`MF-004`, `MF-007`, `SEC-01`, `SEC-03`, `SEC-05`, `SEC-06`, `SEC-07`), and wire `frontend` -> `backend (:8000)` -> `compiler (:8001)` end-to-end without breaking existing modules or introducing heavy Judge0/Redis infrastructure.
- **Options considered:**
  1. Deploy Judge0 + Redis + PostgreSQL workers alongside the existing custom engine.
  2. Keep the custom FastAPI + ephemeral Docker sandbox engine and add bounded in-process queue/batch/status, structured telemetry + cgroup memory sampling, scripted Python `bdb` debugging, Phase 8A security controls, and an authenticated `httpx` proxy on `backend` (`:8000`).
- **Decision:**
  1. **Custom Docker Engine + Bounded In-Process Queue (`4.B`, `4.G`):** Retained ephemeral hardened Docker containers (`--rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 64`) and built `ExecutionJobQueue` (`ThreadPoolExecutor` + `BoundedSemaphore(4)` + `MAX_QUEUE_DEPTH=32`) for `POST /execute/async`, `GET /executions/{job_id}`, and `POST /execute/batch`. Documented Redis swap path cleanly for multi-worker horizontal scaling.
  2. **Additional Language Evaluation (`4.C`):** Kept 8 verified runtime languages (`python`, `c`, `cpp`, `java`, `javascript`, `php`, `ruby`, `go`) and evaluated Rust, TypeScript, Kotlin, and C# (deferred due to `1–2 GB+` image sizes, external package-restore constraints, and slow cold compilation budgets).
  3. **Debugging Scope (`4.H`):** Implemented non-interactive Python `bdb` line-breakpoint variable inspection (`POST /debug`) inside the read-only sandbox; deferred interactive multi-language WebSocket DAP/GDB PTY sessions (`gcc:14` excludes `gdb`).
  4. **Phase 8A Security Hardening (`4.F`):** Added ASGI pre-parse `16 MiB` request-body middleware (`413`), strict UTF-8 `1 MiB` byte checks on single-file `source_code`/`stdin`, optional `X-Compiler-Internal-Token` authentication, read-only `/workspace` + size/file-count-capped `/workspace/__codespacce_build__` separation, non-root `65534:65534` fallback, `linux/amd64` digest metadata (`docker_digest`), `com.codespacce.*` ownership labels + safe `reconcile_orphans()` startup cleanup, and host cgroup v2 `memory.peak` sampling.
  5. **Cross-Service Bridge (`SEC-01`):** Added `backend/app/routes/compiler.py` (`GET /compiler/languages`, `POST /compiler/execute`, `/execute/async`, `/executions/{job_id}`, `/execute/batch`, `/debug`, `/health`) with JWT auth, `project_id` ownership verification, per-user rate/concurrency limits (`429`), `95s` `httpx` timeout, and `X-Compiler-Internal-Token`; aligned `frontend/src/` (`php`, `ruby`, `go`, authenticated proxy routing with `:8001` standalone compatibility).
- **Security/privacy implications:** Pre-parse RAM exhaustion, legacy UTF-8 inflation, runtime `/workspace` tampering/exhaustion, unconfirmed orphan leaks, and unauthenticated direct proxy execution mitigated cleanly; host Docker socket isolation (`SEC-02`) remains an infrastructure worker-host requirement for multi-tenant production.

## ADR-0009 — Isolated Execution-Worker VM Topology and Control-Plane Socket Boundary (`SEC-02`)
- **Status:** ACCEPTED
- **Date:** 2026-12-24
- **Owners/reviewers:** Developer 3
- **Context and problem:** Local rootless Docker could not be enabled without privileged package installation (`dockerd-rootless-setuptool.sh check --force` fails due to missing `uidmap`/`newuidmap`/`newgidmap`, and `slirp4netns`/`pasta` are absent with `SUDO_NOPASSWD=no`), leaving rootful `/var/run/docker.sock` on the development host. Co-locating a rootful Docker socket with PostgreSQL, JWT signing keys, and OAuth secrets creates an unacceptable trust-boundary risk in production.
- **Decision:**
  1. Split deployment into two trust zones: [deploy/docker-compose.control-plane.yml](deploy/docker-compose.control-plane.yml) (`nginx`, `frontend`, `backend`, `postgres` with **zero** `docker.sock` mounts) and [deploy/docker-compose.worker.yml](deploy/docker-compose.worker.yml) (`worker-ingress` TLS allow-listed via [deploy/nginx.worker.tls.conf](deploy/nginx.worker.tls.conf), `compiler`, and `docker-policy-proxy` with **zero** Postgres/JWT/OAuth/SMTP secrets) plus host nftables rules ([deploy/worker-firewall.nft.example](deploy/worker-firewall.nft.example)).
  2. Never mount `/var/run/docker.sock` directly into the `compiler` FastAPI container and do not rely on URL-only proxies such as `tecnativa/docker-socket-proxy` (which cannot prevent `Privileged=true` or arbitrary `Binds` inside `POST /containers/create` JSON bodies): deploy our fail-closed [deploy/docker_policy_proxy.py](deploy/docker_policy_proxy.py) (`DOCKER_HOST=tcp://docker-policy-proxy:2375`) validating every `POST /containers/create` security field, mount source (`/tmp/compiler_*` only), capability/namespace/group-add restriction, image allowlist, and managed-container scoping (`tests/test_policy_proxy_adversarial.py`).
  3. Enforce `COMPILER_SERVICE_URL` scheme validation (`http`/`https` only; rejects `unix://`) in [backend/app/database/config.py](backend/app/database/config.py) and verify statically (`backend/app/` has zero `docker`/`subprocess`/`docker.sock` usage) in [tests/test_worker_isolation_topology.py](tests/test_worker_isolation_topology.py).
- **Remaining prerequisite / limitations:** Because rootful Docker still binds `/tmp/compiler_*` on the Worker VM if rootless Docker (`uidmap` + `slirp4netns`) is not installed, deploy [deploy/docker-compose.worker.yml](deploy/docker-compose.worker.yml) on a dedicated isolated Worker VM (optionally with rootless Docker or Kata microVMs) so PostgreSQL and OAuth/JWT secrets remain outside the Worker VM blast radius. Rootless Docker is explicitly recorded as **not enabled** on the current Kubuntu workstation.
