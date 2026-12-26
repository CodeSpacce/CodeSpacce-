# CodeSpacce — Updated Project Checklist (Reconciled & Modified Baseline)

- **Reference Baseline Reconciled From:** Uploaded [checklist.pdf](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/checklist.pdf) (`2026-12-20`, commit `c833e8a`) + Master Scope PDF
- **Verified Against Live Repository State:** `integration/all-developers` @ `f06af6b` (`2026-12-23`)
- **Cloud Target Extension Added:** **AWS Cloud Adoption & Production Readiness (Section 12)**

---

## Status Legend

- `[x]` **DONE** — Implemented cleanly AND verified working by live execution/test/build in this audit
- `[~]` **PARTIAL / INTEGRATION PENDING** — Built in component/service/unit-tested form, **but** unwired across tiers (`localStorage`, unmounted routers, missing proxy), or environment-blocked (`:5432` Postgres / Docker stopped locally)
- `[!]` **BROKEN / SECURITY FAIL / MODIFIED DEFECT** — Implemented with active failure, contract `404`, Windows runtime crash, or security leak
- `[ ]` **PENDING / NOT IMPLEMENTED** — Missing implementation
- `[>]` **DEFERRED (Post-MVP)** — Intentionally postponed to Phases 2–4 (`Debugging`, `Version History`, `Real-Time CRDT Collaboration`, `Enterprise/Education`)
- *(Note)* **NEW / MODIFIED SINCE `checklist.pdf` (`c833e8a`):** Explicitly highlights work completed or changed between `c833e8a` and `f06af6b`.

---

## Summary of Major Modifications & New Work Since `checklist.pdf` (`c833e8a`)

| Area | Status in `checklist.pdf` (`2026-12-20`) | Updated Reality in `f06af6b` (`2026-12-23`) | Checklist Impact |
|---|---|---|---|
| **Authentication (Dev 1 + Dev 2)** | Google OAuth only (`POST /auth/login` absent, Email/Register/Forgot/Reset UI not wired to backend) | **ADDED:** Email/Password registration + OTP verification (`register`, `verify-otp`, `resend-otp`), `POST /auth/login`, `POST /auth/forgot-password`, `POST /auth/reset-password`, `GoogleSignInButton.tsx`, `ForgotPassword.tsx`, `ResetPassword.tsx`, `ProfileSetup.tsx`, Alembic `7c3a9f10b4e2` & `9e4b2c18a7f1` (`11` `/auth/*` routes, `44` auth tests written) | `checklist.pdf` marked Login/Register UI done prematurely; now BE+FE auth schemas match (`58` DB tests blocked locally by stopped Postgres `:5432`, FE routes still unguarded, live SMTP unconfigured) |
| **Compiler Languages & Multi-File (Dev 3)** | `4` languages only (Python, C, C++, Java), single-file only, `54` unit tests | **ADDED:** `javascript` (`node:24`), `php` (`8.4`), `ruby` (`3.4`), `go` (`1.26`), AND full **multi-file execution** (`files[]` up to `32` files/`4 MiB`), totaling **`8` languages** and **`294` tests** (`184` pass / `15` Windows POSIX fails / `95` `-m docker` blocked) | Pivoted permanently from Judge0/Redis to FastAPI + Docker CLI; discovered Windows compatibility failure (`os.O_DIRECTORY` + `os.killpg` + `--user` drop) |
| **GitHub Integration (Dev 4)** | Branch create/delete & commit history marked unimplemented; `44` tests | **ADDED:** `POST`/`DELETE .../branches`, `GET .../commits`, `GET .../commits/{ref}`; suite grew to **`52/52` passing tests** — **STILL 100% unmounted** in `main.py` (`RuntimeError` adapters, `0` DB migrations, `0` UI) | **REGRESSION:** Commits `c344194`/`afe04f4`/`c3eb0fa` leaked real-shaped GitHub OAuth credentials into tracked [backend/.env.example](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/.env.example#L20-L21) |
| **Frontend Dashboard & Sync (Dev 1)** | UI marked checked (`[x]`), cloud sync noted pending | Verified `Dashboard` uses `localStorage` (`proj-*`), `Workspace` targets nonexistent `PUT /workspace/files/:id`, `client.ts` skips global Bearer header, `/dashboard` & `/workspace` lack `<ProtectedRoute>` | Tightened from `checklist.pdf`'s inflated `[x]` UI checkboxes to strict `[~]`/`[!]` end-to-end status |
| **Cloud Strategy Modification** | S3 & Production cloud not selected yet | User selected **AWS Cloud** (`S3`, `RDS PostgreSQL`, `ECS`/`EC2`/`EKS`, `ECR`, `CloudFront`, `Secrets Manager`, `KMS`, `SES`, `ElastiCache`) | Added **Section 12 (AWS Cloud Adoption Checklist)** + dedicated guide & architecture diagrams |

---

## Developer-Wise Progress Snapshot (`f06af6b`)

| Developer | Applicable Items | DONE (`[x]`) | PARTIAL (`[~]`) | FAIL (`[!]`) | NOT IMPL (`[ ]`) | NOT VERIFIED | DEFERRED (`[>]`) | Verified % |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Developer 1 (Frontend)** | 87 | 35 | 26 | 3 | 18 | 5 | 2 | **40.2%** |
| **Developer 2 (Backend)** | 79 | 10 | 25 | 3 | 19 | 22 *(blocked `:5432`)* | 6 | **12.7%** |
| **Developer 3 (Compiler)** | 113 | 15 | 28 | 16 | 32 | 22 *(blocked Docker)* | 13 | **13.3%** |
| **Developer 4 (Integrations)** | 57 | 3 | 47 | 1 | 6 | 0 | 7 | **5.3%** |
| **Overall (incl. Sections 6–11)** | **484** | **75** | **190** | **54** | **109** | **56** | **51** | **15.5%** |

---

## Part 1 — Developer 1: Frontend & UI/UX (`89` Items)

### 2.A Design and Planning
- [x] Review and finalize sitemap ([App.tsx](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/App.tsx#L121-L143))
- [x] Finalize dashboard wireframes ([Dashboard.tsx](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/pages/Dashboard.tsx))
- [x] Finalize workspace wireframes ([Workspace.tsx](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/pages/Workspace.tsx))
- [x] Create login, registration, OTP, forgot/reset, and profile setup layouts *(MODIFIED: expanded to 6 auth screens)*
- [x] Create responsive layouts ([useMediaQuery.ts](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/hooks/useMediaQuery.ts))
- [x] Define typography, colors, spacing & Tailwind CSS 4 IDE tokens
- [x] Define light and dark themes ([useTheme.ts](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/hooks/useTheme.ts))
- [x] Create reusable UI library (`Button`, `Card`, `Dropdown`, `EmptyState`, `Input`, `Modal`, `Spinner`, `Toast`)
- [ ] *(NOT VERIFIED)* Formal cross-team design sign-off record in repository

### 2.B Authentication Screens *(MODIFIED since `checklist.pdf`)*
- [x] Login page aligned with `POST /auth/login` ([Login.tsx](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/pages/Login.tsx))
- [~] **NEW:** Google Sign-in interface ([GoogleSignInButton.tsx](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/components/auth/GoogleSignInButton.tsx)) — UI redirects to `/auth/google/login`; live OAuth callback & Postgres session unverified here
- [~] **MODIFIED:** Registration page ([Register.tsx](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/pages/Register.tsx#L182-L196)) — collects optional `github` handle then omits it in [authService.ts](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/services/authService.ts#L111-L115); live SMTP OTP unverified
- [~] **NEW:** Forgot & Reset Password pages ([ForgotPassword.tsx](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/pages/ForgotPassword.tsx), [ResetPassword.tsx](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/pages/ResetPassword.tsx)) — matches backend contract; live SMTP unverified
- [~] **NEW:** Profile Setup page ([ProfileSetup.tsx](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/pages/ProfileSetup.tsx)) — `isProfileUpdateSupported()` returns `false`; updates React memory only
- [x] Logout functionality ([AuthContext.tsx](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/contexts/AuthContext.tsx))
- [x] Authentication error states & validation ([VerifyOTP.tsx](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/pages/VerifyOTP.tsx), `Toast.tsx`)

### 2.C Main Dashboard *(REGRADED strictly from `checklist.pdf`)*
- [~] Dashboard homepage — polished UI, **missing `<ProtectedRoute>`** in [App.tsx](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/App.tsx#L121-L143)
- [~] Recent projects — stored strictly in `localStorage` (`proj-*`), `0` backend `/projects` calls ([dashboardService.ts](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/services/dashboardService.ts))
- [~] Create new project — creates `proj-*` in `localStorage` only (`POST /projects` unused)
- [~] Open existing project — passes `proj-*` ID which fails `/^\d+$/.test` remote check
- [~] Search projects — local filter only; backend `GET /projects` lacks `?q=`
- [x] Project cards and list view toggle ([ProjectViews.tsx](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/components/dashboard/ProjectViews.tsx))
- [~] Recent activity — `localStorage` demo events only ([RecentActivityPanel.tsx](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/components/dashboard/RecentActivityPanel.tsx))
- [~] User profile menu ([DashboardHeader.tsx](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/components/dashboard/DashboardHeader.tsx)) — unauthenticated entry & no backend profile update
- [~] **NEW:** Notifications interface — `localStorage` demo notifications dropdown + read/unread toggles (no backend API)

### 2.D Code Editor
- [x] Integrate Monaco Editor (`@monaco-editor/react` + manual vendor chunks in [vite.config.ts](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/vite.config.ts))
- [x] Syntax highlighting across 7 Monaco languages ([monacoSetup.ts](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/utils/monacoSetup.ts))
- [~] Language selection ([languages.ts](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/utils/languages.ts)) — omits Dev 3's `php`/`ruby`/`go` & displays hardcoded stale versions vs `:8001`
- [~] Code autocomplete — Monaco web IntelliSense + static C/C++/Py/Java snippets; no LSP (`clangd`/`pyright`/`jdtls`)
- [x] Line numbering
- [x] Multiple editor tabs ([EditorTabs.tsx](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/components/workspace/EditorTabs.tsx))
- [x] Find and replace (`Ctrl+F` / `Ctrl+H`)
- [~] Code formatting ([codeFormatter.ts](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/utils/codeFormatter.ts)) — built-in web formatters only; lacks AST formatters (`clang-format`/`black`)
- [x] Keyboard shortcuts & Command Palette ([CommandPalette.tsx](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/components/workspace/CommandPalette.tsx))
- [!] `Ctrl + S` cloud save ([workspaceService.ts](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/services/workspaceService.ts#L63-L156)) — targets broken `PUT /workspace/files/:id` (`404`), skips non-numeric IDs, lacks global Bearer token
- [x] Editor zoom controls (persisted in `localStorage`)
- [x] Theme switching (IDE CSS + Monaco sync)
- [x] Editor settings modal ([WorkspaceModals.tsx](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/components/workspace/WorkspaceModals.tsx))

### 2.E Workspace Layout, 2.F Execution Interface & 2.G File Operations
- [~] Left navigation rail ([ActivityRail.tsx](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/components/workspace/ActivityRail.tsx)) — `4/8` items (`My Projects`, `My Files`, `Activity`, `Achievements`) open placeholder modals
- [~] File explorer ([LanguageExplorer.tsx](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/components/workspace/LanguageExplorer.tsx)) — flat `localStorage` file list
- [ ] Folder navigation & folder creation/move UI
- [x] Central Monaco editor, right-side output panel UI, resizable splits, tab nav, status bar
- [~] Bottom terminal panel ([TerminalPanel.tsx](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/components/workspace/TerminalPanel.tsx)) — live Monaco `Problems` works; Terminal tab parses simulated browser commands (no PTY)
- [!] Cloud synchronization indicator — falsely displays `"All changes saved"` / `"Ready"` for local-only saves
- [~] Execution Run button ([compilerService.ts](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/src/services/compilerService.ts)) — hits unauthenticated `:8001` directly only for C/C++/Py/Java single-file; `'Node.js 20 LTS (Simulated)'` hits mock; omits PHP/Ruby/Go/multi-file
- [ ] Stop / cancel execution button
- [>] Debug button *(Deferred to post-MVP)*
- [x] Stdout panel, Error/Problems panels, execution status badge
- [~] Stdin, compile error, runtime error, execution time display (UI ready; live compiled execution unverified locally & JS ignores stdin)
- [!] Memory usage display — compiler always returns `memory: null`
- [~] Create, rename, delete files (`localStorage` only; not wired to `/projects/{id}/files`)
- [x] Download individual file (Blob) & Open multiple files
- [ ] Upload files/folders & Download project ZIP UI

### 2.H Sharing UI, 2.I Accessibility & 2.J Frontend Testing
- [ ] Sharing UI (Share modal, invite collaborators, Viewer/Editor badge, shared projects tab, copy link) — `0` UI (`NOT IMPLEMENTED`)
- [>] Real-time collaboration status indicator *(Deferred to Phase 3)*
- [ ] *(NOT VERIFIED)* Automated desktop/tablet/mobile Playwright & keyboard accessibility verification in this audit *(Tailwind classes built cleanly)*
- [x] Reusable loading (`Spinner`), empty (`EmptyState`), error (`Toast`, `*` NotFound), & notification states
- [ ] Frontend automated testing (Component, Editor, API, Auth, Responsive, Browser matrix, Performance) — **`0` test runners/specs exist in `frontend/`**

---

## Part 2 — Developer 2: Backend, Auth & Cloud Infrastructure (`85` Items)

### 3.A Backend Foundation & 3.B Authentication *(MODIFIED since `checklist.pdf`)*
- [x] FastAPI repository, project structure (`database`, `models`, `routes`, `schemas`, `services`, `integrations`), Pydantic `Settings`, validation schemas, OpenAPI (`21` routes), CORS
- [!] Environment variables & API secret hygiene — non-placeholder `GITHUB_CLIENT_ID` & `GITHUB_CLIENT_SECRET` leaked in [backend/.env.example](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/.env.example#L20-L21)
- [~] Database connections & centralized error handling — `7` SQLAlchemy mappers configure cleanly, **but** `:5432` Postgres stopped locally & Dev 4 `d4_exceptions` unmounted
- [ ] API versioning (`/api/v1`)
- [x] **MODIFIED:** Secure token handling (`scrypt`, SHA-256 refresh/OTP/reset hashes, `HttpOnly` cookies, constant-time checks)
- [~] **NEW:** Email/Password registration + OTP verify/resend & Google OAuth (`auth.py` `11` routes) — coded & mounted; live Postgres tests blocked (`:5432`), SMTP mocked, FE drops `github` field
- [ ] *(NOT VERIFIED `:5432`)* Login, AuthSession tracking, Refresh rotation, Logout (`POST /auth/login`, `/refresh`, `/logout` mounted; `42` DB auth tests blocked by stopped Postgres)
- [~] User profile & permissions — `GET /auth/me` exists (`PATCH /auth/me` & account delete missing); `owner_id` checks exist without Dev 4 RBAC

### 3.C Database, 3.D Cloud Storage, 3.E Sync, 3.F Version History & 3.G–3.I APIs/Security/Tests
- [~] Schema design, `files` table (`files.version` missing), migrations (`4` revisions, head `9e4b2c18a7f1`), indexes — live `alembic upgrade head` & DB tests blocked on stopped `:5432`
- [ ] *(NOT VERIFIED `:5432`)* `users`, `projects`, `folders` Postgres verification & CRUD APIs (`POST/GET/PATCH/DELETE /projects`, `/folders`, `/files`) — routes mounted, DB tests blocked locally
- [ ] Sharing tables (`ProjectMember`, `ShareLink`), `execution_history`, GitHub sync tables (`GitHubConnection`, `RepositoryLink`, `GitHubOAuthTransaction`), automated DB backups (`NOT IMPLEMENTED`)
- [x] Storage architecture selected (PostgreSQL `Text` for MVP)
- [ ] S3-compatible object storage — missing (targeted in **AWS Cloud Migration Section 12**)
- [~] Upload/download, quotas, isolation, `Ctrl+S` endpoint (`PATCH /files/{id}` unused by FE), conflict detection (row lock vs unmounted `concurrency_service`)
- [ ] Automatic cloud saving, retry mechanism, sync status, cross-device recovery, `GET /projects?q=` search, audit logging
- [>] File Version History (`D2-F1..F6`) *(Deferred to Phase 2)*
- [!] Global HTTP rate limiting (`30s` OTP resend cooldown only; missing on `/login`, `/forgot-password`, `/projects`, `/compiler`)
- [x] Unit test subset passed (`8/8` non-DB Dev 2 + `52/52` Dev 4 = `60` passed)
- [ ] *(NOT VERIFIED `:5432`)* API integration, Auth, Database, File, Permission Postgres tests (`58` DB tests blocked locally)
- [ ] Autosave tests, Cross-device sync tests, Load tests (`NOT IMPLEMENTED`)

---

## Part 3 — Developer 3: Compiler & Execution Engine (`126` Items)

### 4.A Dev Environment, 4.B Judge0 Pivot & 4.C Language Support *(MODIFIED since `checklist.pdf`)*
- [x] Git & CI workflow ([.github/workflows/ci.yml](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/.github/workflows/ci.yml) `compiler-unit` + `compiler-docker`)
- [~] Container management & module structure (`app/` collides with `backend/app/`)
- [!] Windows 11 compatibility & Docker connectivity — `15/199` unit tests FAILED on native Windows (`os.killpg`, `os.O_DIRECTORY`, `WinError 1314`); Docker daemon stopped locally (`docker info` exit `1`)
- [ ] *(NOT VERIFIED)* WSL2 / Ubuntu / Docker Desktop parity inside WSL2
- [ ] Multi-service Docker Compose (`app/` absent from Compose)
- [ ] **MODIFIED (Permanent Pivot):** Judge0 CE, submission tokens/polling, batch execution, async queue, Redis (`:6379`), worker tier, Postgres persistence (`NOT IMPLEMENTED` — custom synchronous FastAPI + Docker CLI architecture chosen)
- [~] **NEW (`8` Languages):** Python `3.13`, C `GCC 14`, C++ `GCC 14`, Java `OpenJDK 21` (`NOT VERIFIED` locally without Docker); JS `Node 24`, PHP `8.4`, Ruby `3.4`, Go `1.26` (`PARTIAL`: specs/validation exist, timeout unit tests failed on Windows, omitted from FE); registry uses mutable tags instead of `@sha256`

### 4.D Execution API, 4.E Compilation, 4.F Security, 4.G–4.J Queue/Monitor/Tests *(MODIFIED)*
- [x] FastAPI compiler service (`4` routes), `/health`, `/languages`, single-file validation/size caps, bounded `stdin`/`stdout`/`stderr`/`compile_output` (`test_bounded_capture` `9/9`, `test_execution_validation` `19/19`, `test_execution_route` `10/10`), missing input/invalid source handling, security docs
- [~] `/execute` dispatch, error normalization (`34/34` mocked pass), CPU/memory/PID/network flags, concurrency limits (`BoundedSemaphore(4)`), stdout logs, `time` metric (`Partial` — live container runs deselected `-m docker` & missing numeric `exit_code`)
- [!] **NEW Multi-File Execution (`project_workspace.py`):** Implemented across 8 languages, **FAILS on native Windows (`os.O_DIRECTORY`)** (`3` failures in `test_multifile_validation.py`, `32` Docker tests deselected, unwired in FE)
- [!] Timeouts (`11` tests fail on Windows `os.killpg`), Filesystem restriction (symlink + `O_DIRECTORY` fail + `SEC-03` no bind disk quota), Container privileges (`--user uid:gid` dropped on Windows + `docker.sock` risk), Simultaneous user concurrency test fail, `memory` always returns `null`
- [ ] Status/batch execution, async queue, Redis workers, execution quotas, **API authentication (`SEC-01` critical!)**, Prometheus/Sentry metrics, load tests
- [>] Debugging Infrastructure (`D3-H1..H13`: GDB/debugpy/JDI/Node inspector/DAP) *(Deferred to post-MVP)*

---

## Part 4 — Developer 4: GitHub, Files, Sharing & Integrations (`64` Items)

### 5.A GitHub, 5.B Exports, 5.C Sharing, 5.D Concurrency, 5.E–5.F Tests *(MODIFIED since `checklist.pdf`)*
- [x] GitHub OAuth ADR & setup docs ([ADR-0005](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/ADR-0005-GITHUB-INTEGRATION.md), [GITHUB_OAUTH_SETUP.md](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/docs/GITHUB_OAUTH_SETUP.md)), Collaboration concurrency ADR ([DECISIONS.md](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/DECISIONS.md)), Integration contract docs ([API-CONTRACTS.md](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/API-CONTRACTS.md))
- [!] Register GitHub OAuth App & Env Security — real-shaped OAuth credentials committed to [backend/.env.example](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/.env.example#L20-L21); local `GITHUB_TOKEN_ENCRYPTION_KEY` unconfigured
- [~] **UPDATED:** GitHub OAuth, repo list/import/select/branch, file retrieval, commit/push/pull, **NEW branch create/delete**, **NEW commit history/detail**, conflict `409`, disconnect (`github.py`) — ALL pass in-memory mocked unit tests, **0% mounted in `main.py`, `RuntimeError` adapters, 0 Postgres models/migrations, 0 UI**
- [~] ZIP project & folder streaming export (`exports.py`), `file_security.py` guards, Sharing RBAC (`owner`/`editor`/`viewer` + hashed links in `sharing.py`), Optimistic ETag `409` concurrency (`concurrency_service.py`), **52/52 tests pass in `InMemoryWorkspaceStore`** — ALL unmounted / unwired from Dev 2 Postgres CRUD & missing UI
- [ ] Bulk folder upload endpoint, private/public repo project visibility toggle, package config, PTY terminal server, external Git providers
- [>] Live CRDT/WebSocket collaborator presence, shared live editing, collab session tests (`5.D.2,3,5,6,7,8` + `5.F.10`) *(Deferred to Phase 3)*

---

## Section 12 — NEW AWS Cloud Adoption & Production Deployment Checklist

Added per project cloud migration plan (see [AWS_CLOUD_USAGE_GUIDE.md](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/docs/AWS_CLOUD_USAGE_GUIDE.md) & [AWS_END_TO_END_ARCHITECTURE_DIAGRAMS.md](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/docs/AWS_END_TO_END_ARCHITECTURE_DIAGRAMS.md)):

- [ ] **AWS-01 (Security/Secrets):** Rotate leaked GitHub OAuth app secret, strip [backend/.env.example](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/.env.example#L20-L21), store `JWT_SECRET_KEY`, `DATABASE_URL`, Google/GitHub OAuth creds, SMTP/SES creds, and `TokenCrypto` Fernet keys in **AWS Secrets Manager** backed by **AWS KMS**.
- [ ] **AWS-02 (Networking & Edge):** Provision VPC (public subnets for ALB, private app subnets for Backend/RDS/Redis, isolated sandbox subnet for Compiler Workers), **Route 53** DNS, **ACM** TLS certificates (`COOKIE_SECURE=true`), and **AWS WAF**.
- [ ] **AWS-03 (Frontend CDN):** Deploy `frontend/dist` Monaco static assets to **Amazon S3** served via **Amazon CloudFront** with Brotli/Gzip caching & SPA fallback (`index.html`).
- [ ] **AWS-04 (Container Registry):** Push `frontend`, `backend`, `compiler` images AND pre-cache all **7 Compiler runtime base images** (`python:3.13-slim`, `gcc:14`, `eclipse-temurin:21-jdk`, `node:24-bookworm-slim`, `php:8.4-cli`, `ruby:3.4-slim`, `golang:1.26-bookworm`) in **Amazon ECR** (CI via GitHub Actions OIDC).
- [ ] **AWS-05 (Managed Database & Migrations):** Provision **Amazon RDS for PostgreSQL 16** (or Aurora) in private subnet with automated daily snapshots & run `alembic upgrade head` (including new Dev 4 schema migration).
- [ ] **AWS-06 (Cloud Object Storage):** Add S3 storage adapter (`boto3`) for multi-file project blobs, large uploads, and **Amazon S3** presigned ZIP exports (`exports.py`).
- [ ] **AWS-07 (Compiler Compute — Linux Native):** Deploy `:8001` Compiler Engine strictly on Linux **EC2 / ECS-on-EC2 / EKS** worker nodes (NEVER Lambda or Fargate without VM sandbox because Docker CLI requires container host access) behind authenticated `:8000` backend proxy (`/compiler/execute`).
- [ ] **AWS-08 (Email & Rate Limiting):** Configure **Amazon SES** for OTP & password reset SMTP; deploy **Amazon ElastiCache (Redis)** for HTTP rate limiting & async compiler queueing (optional Wave 2).
- [ ] **AWS-09 (Observability & Ops):** Route structured JSON logs & health alarms from Backend & Compiler to **Amazon CloudWatch** + **SNS** alerts.
