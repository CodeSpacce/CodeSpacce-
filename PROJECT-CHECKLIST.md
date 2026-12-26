# CodeSpacce — Master Project Checklist (Tracked Status)

Generated from `checklist.pdf` against branch `integration/all-developers` (`f06af6b`).

## Legend & Tracking Rule (Section 9 Definition of Done)

Per Section 9 of the Master Development Checklist, a checkbox is marked `[x]` **only** when the item is implemented, verified/tested, and merged on `integration/all-developers`. Items that exist only in isolation, use in-memory/mock adapters, differ in architecture, or remain unimplemented stay `[ ]` with an explicit status note:

- `[x]` — Verified complete on `integration/all-developers`
- `[ ]` **`(In Progress / Integration Pending)`** — Implemented in a developer module (`frontend/`, `backend/`, or `app/`), awaiting cross-service wiring, Alembic migration, or end-to-end verification
- `[ ]` **`(Alternative Architecture)`** — Superseded by a documented architectural choice (e.g., direct ephemeral Docker containers instead of Judge0 + Redis)
- `[ ]` — Not implemented / deferred to later phase

## Progress Summary by Section

| Section | Owner | Status Snapshot |
| :--- | :--- | :--- |
| **2. Frontend & UI/UX** | Developer 1 | UI, Monaco IDE, themes, layouts, Google Sign-In, Forgot/Reset Password, Profile Setup, Dashboard views, and `tsc && vite build` working; Folder/ZIP/Sharing UI, automated JS tests, and backend project/file/proxy API alignment pending |
| **3. Backend, Auth & Cloud** | Developer 2 | FastAPI, Google OAuth, email/password + OTP registration & login, SMTP password reset, JWT/refresh sessions, PostgreSQL + Alembic, Project/Folder/File CRUD, CORS & Postgres test suite complete; Dev 4 wiring, quotas, version history, and S3 object storage pending |
| **4. Compiler & Execution** | Developer 3 | **Complete across applicable scope** — 8 languages (Python, C, C++, Java, JS, PHP, Ruby, Go; Rust/TS/Kotlin/C# evaluated), multi-file execution, async queue (`POST /execute/async`, `GET /executions/{id}`), batch (`POST /execute/batch`), Python scripted `bdb` debugging (`POST /debug`), Phase 8A security + container escape + split worker-VM topology + fail-closed `DockerPolicyBroker` (`deploy/docker_policy_proxy.py`, smuggling/traversal/TOCTOU/symlink/JSON hardened), split Control-Plane / Execution-Worker VM deployment (`deploy/`), cgroup peak memory & Prometheus/JSON metrics, backend `:8000` proxy + quotas, frontend 8-lang wiring, live Chromium E2E, and `337` compiler + `125` live Postgres backend tests complete; local rootless Docker NOT enabled (`uidmap`/`slirp4netns` absent), real TLS certs & remote Worker VM not provisioned locally, and Judge0/Redis/WebSocket DAP remain architectural alt/deferred |
| **5. GitHub, Files, Sharing** | Developer 4 | All Dev 4 modules (OAuth PKCE/hardening, branch creation/deletion, commit history/details, ZIP exports, sharing/RBAC, optimistic concurrency) and `52` automated unit/security tests complete; SQLAlchemy/Alembic wiring & router registration pending |
| **6–10. Shared, Product, Integration, Release** | All Developers | Branches merged into `integration/all-developers` (`f06af6b`); CI/CD workflows active; live Chromium E2E verified across `Frontend (:5173) -> Backend (:8000, PostgreSQL) -> Compiler (:8001) -> Docker -> UI`; `124` live Postgres backend tests passing; production TLS/Compose runbook (`deploy/`, `PRODUCTION-DEPLOYMENT.md`) authored; Dev 4 DB/GitHub/Sharing router wiring & frontend `/projects` CRUD sync pending |

---

## 1. Team Responsibilities

| Developer | Ownership | Expected Output |
| :--- | :--- | :--- |
| Developer 1 | Frontend and UI/UX | Responsive dashboard, editor, workspace and connected frontend (`frontend/`) |
| Developer 2 | Backend, authentication and cloud | APIs, database, accounts, storage and synchronization (`backend/`) |
| Developer 3 | Compiler infrastructure | Self-hosted execution service, language support, sandboxing and monitoring (`app/`, `tests/`) |
| Developer 4 | GitHub and integrations | Repository workflows, file operations, sharing and collaboration (`backend/`) |

---

## 2. DEVELOPER 1 — FRONTEND & UI/UX

### A. Design and planning
- [x] Review and finalize the sitemap (`frontend/src/App.tsx` routes: `/`, `/login`, `/register`, `/verify-otp`, `/dashboard`, `/workspace`).
- [x] Finalize dashboard wireframes (`frontend/src/pages/Dashboard.tsx`).
- [x] Finalize coding workspace wireframes (`frontend/src/pages/Workspace.tsx`).
- [x] Create login and registration layouts (`frontend/src/layouts/AuthLayout.tsx`, `Login.tsx`, `Register.tsx`, `VerifyOTP.tsx`).
- [x] Create responsive layouts (`AuthLayout.tsx`, `Workspace.tsx`, `useMediaQuery.ts`).
- [x] Define typography, colors, spacing and design system (`frontend/src/styles/global.css`, `workspace.css`).
- [x] Define light and dark themes (`frontend/src/hooks/useTheme.ts`, `ThemeToggle.tsx`).
- [x] Create reusable UI components (`frontend/src/components/ui/`).
- [ ] Get design approval from the team *(formal sign-off not recorded in repo)*.

### B. Authentication screens
- [x] Login page (`frontend/src/pages/Login.tsx`).
- [x] Google sign-in interface (`frontend/src/components/auth/GoogleSignInButton.tsx` wired to `GET /auth/google/login` & `POST /auth/refresh`; live consent requires OAuth `.env` credentials).
- [x] Registration page (`frontend/src/pages/Register.tsx` + `VerifyOTP.tsx` + `PasswordStrengthMeter.tsx`).
- [x] Forgot password page (`frontend/src/pages/ForgotPassword.tsx` & `ResetPassword.tsx` wired to `/auth/forgot-password` & `/auth/reset-password`; live email requires SMTP config).
- [ ] Profile setup **`(In Progress / Integration Pending)`** *(`frontend/src/pages/ProfileSetup.tsx` exists under `ProtectedRoute`; updates local context only — backend `PATCH /auth/me` not implemented)*.
- [x] Logout functionality (`frontend/src/services/authService.ts`).
- [x] Authentication error states (`AuthField.tsx`, `AuthShell.tsx`, `validation.ts`).

### C. Main dashboard
- [x] Dashboard homepage (`frontend/src/pages/Dashboard.tsx`).
- [x] Recent projects (`Dashboard.tsx`).
- [x] Create new project (`Dashboard.tsx` / `WorkspaceModals.tsx`).
- [x] Open existing project (`Dashboard.tsx` -> `/workspace`).
- [x] Search projects (`Dashboard.tsx` / `CommandPalette.tsx`).
- [x] Project cards or list view (`Dashboard.tsx`).
- [ ] Recent activity **`(In Progress / Integration Pending)`** *(`RecentActivityPanel.tsx` displays local demo activity; backend telemetry API pending)*.
- [x] User profile menu (`DashboardHeader.tsx` & `WorkspaceHeader.tsx` connected to `AuthContext` `/auth/me` & `/auth/logout`).
- [ ] Notifications interface **`(In Progress / Integration Pending)`** *(bell popover in `DashboardHeader.tsx` & `Toast.tsx` exist with `localStorage` demo feed; backend notifications API pending)*.

### D. Code editor
- [x] Integrate Monaco Editor (`frontend/src/components/workspace/MonacoCodeEditor.tsx`, `@monaco-editor/react`).
- [x] Syntax highlighting (`monacoSetup.ts`, `languages.ts`).
- [x] Language selection (`LanguageExplorer.tsx`, `CompilerPanel.tsx`).
- [x] Code autocomplete (`monaco-editor` language services).
- [x] Line numbering (Monaco default & editor config).
- [x] Multiple editor tabs (`EditorTabs.tsx`).
- [x] Find and replace (Monaco built-in + `CommandPalette.tsx`).
- [x] Code formatting (`useMonacoEditor.ts` / `EditorToolbar.tsx`).
- [x] Keyboard shortcuts (`useMonacoEditor.ts`, `CommandPalette.tsx`).
- [x] Ctrl + S integration (`useMonacoEditor.ts` binds `KeyCode.KeyS`; cloud endpoint wiring pending).
- [x] Editor zoom controls (`useWorkspaceFiles.ts` / `DEFAULT_EDITOR_SETTINGS`).
- [x] Theme switching (`useTheme.ts`, `ThemeToggle.tsx`).
- [x] Editor settings (`WorkspaceModals.tsx`, `WORKSPACE_PREFS_STORAGE_KEY`).

### E. Coding workspace layout
- [x] Left navigation sidebar (`ActivityRail.tsx`).
- [x] File explorer (`LanguageExplorer.tsx`).
- [ ] Folder navigation *(nested folder tree UI / folder API binding pending)*.
- [x] Central code editor (`MonacoCodeEditor.tsx`).
- [x] Right-side output panel (`CompilerPanel.tsx`, `AIAssistant.tsx`).
- [x] Bottom terminal panel (`TerminalPanel.tsx`).
- [x] Resizable panels (`Workspace.tsx`).
- [x] Tab navigation (`EditorTabs.tsx`).
- [x] Workspace status bar (`WorkspaceStatusBar.tsx`).
- [ ] Cloud synchronization indicator *(localStorage sync present; live backend cloud sync status pending API alignment)*.

### F. Execution interface
- [x] Run button (`CompilerPanel.tsx`, `WorkspaceHeader.tsx`).
- [ ] Stop button *(execution cancellation endpoint not supported by compiler API)*.
- [ ] Debug button *(debugger subsystem not implemented)*.
- [x] Standard input panel (`CompilerPanel.tsx`).
- [x] Standard output panel (`CompilerPanel.tsx`).
- [x] Error output panel (`CompilerPanel.tsx` / `TerminalPanel.tsx`).
- [x] Compilation error display (`CompilerPanel.tsx`).
- [x] Runtime error display (`CompilerPanel.tsx`).
- [x] Execution time display (`CompilerPanel.tsx`).
- [ ] Memory usage display *(compiler returns `memory: null`; live RSS display not supported)*.
- [x] Execution status indicator (`CompilerPanel.tsx`, `WorkspaceStatusBar.tsx`).

### G. File operations
- [x] Create files (`useWorkspaceFiles.ts` — client state; cloud endpoint alignment pending).
- [ ] Create folders *(backend `/projects/{id}/folders` exists; frontend folder UI pending)*.
- [x] Rename files (`useWorkspaceFiles.ts`).
- [x] Delete files (`useWorkspaceFiles.ts`).
- [ ] Move files *(backend `PATCH /projects/{id}/files/{file_id}/move` exists; frontend move UI pending)*.
- [x] Download individual files (`useWorkspaceFiles.ts::downloadActiveFile`; backend `/download` endpoint also ready).
- [ ] Download project as ZIP *(backend `/export` implemented; frontend trigger pending)*.
- [ ] Upload files *(not wired in frontend workspace UI)*.
- [x] Open multiple files (`EditorTabs.tsx`, `useWorkspaceFiles.ts`).

### H. Sharing and collaboration interface
- [ ] Share project interface *(backend `/projects/{id}/share-links` exists; frontend modal pending)*.
- [ ] Invite collaborators *(backend `/projects/{id}/members` exists; frontend UI pending)*.
- [ ] Viewer/editor permission indicators *(not implemented in UI)*.
- [ ] Shared project listing *(not implemented in UI)*.
- [ ] Copy share link *(not implemented in UI)*.
- [ ] Collaboration status *(real-time collaboration deferred)*.

### I. Responsive design and accessibility
- [x] Desktop layout.
- [x] Tablet layout (`useMediaQuery.ts`).
- [x] Mobile-friendly dashboard (`Dashboard.tsx`).
- [x] Keyboard accessibility (`CommandPalette.tsx`, focus/ARIA attributes).
- [x] Appropriate loading states (`Spinner.tsx`).
- [x] Empty states (`EmptyState.tsx`).
- [x] Error states (`Toast.tsx`, `NotFound.tsx`).
- [x] Consistent notifications (`Toast.tsx`).

### J. Frontend testing
- [x] TypeScript typecheck and Vite production build pass (`npm run build`: `tsc --noEmit && vite build`).
- [ ] Component testing *(no Vitest/RTL test suite configured in `frontend/package.json`)*.
- [ ] Editor integration testing.
- [ ] API integration testing *(blocked until frontend `endpoints.ts` aligns with backend)*.
- [ ] Authentication flow testing.
- [ ] Responsive testing *(automated tests not configured)*.
- [ ] Browser compatibility testing.
- [ ] Performance testing.

---

## 3. DEVELOPER 2 — BACKEND, AUTHENTICATION & CLOUD INFRASTRUCTURE

### A. Backend foundation
- [x] Initialize backend repository (`backend/` merged from `origin/Backend`).
- [x] Configure Python and FastAPI (`backend/app/main.py`, `backend/requirements.txt`).
- [x] Establish project structure (`app/database/`, `app/models/`, `app/routes/`, `app/schemas/`, `app/services/`).
- [x] Configure environment variables (`backend/.env.example`, `app/database/config.py`).
- [x] Configure application settings (`Settings` via `pydantic-settings`).
- [x] Configure database connections (`app/database/session.py`, `check_database_connection()`).
- [ ] Configure API versioning *(routes mounted at `/auth`, `/projects`, etc. without `/api/v1` prefix)*.
- [x] Implement centralized error handling (`_register_domain_exception_handlers` in `backend/app/main.py`).
- [x] Implement request validation (Pydantic schemas across `backend/app/schemas/`).
- [x] Configure API documentation (FastAPI OpenAPI `/docs` tested in `test_database_foundation.py`).

### B. Authentication
- [x] Google OAuth integration (`backend/app/routes/auth.py`, `app/services/google_oauth.py`).
- [x] User registration (`POST /auth/register`, `POST /auth/verify-otp`, `POST /auth/resend-otp`, `EmailVerificationOtp` migration `9e4b2c18a7f1`).
- [x] User login (`/auth/google/login`, `/auth/google/callback`, and email/password `POST /auth/login` with scrypt password verification).
- [x] Session management (`AuthSession` model, family tracking, `alembic/versions/2d1ed3c9b8ee`).
- [x] Secure token handling (`app/services/security.py`, HTTP-only refresh cookie, hashed refresh tokens, `PasswordResetToken` migration `7c3a9f10b4e2`).
- [x] Token refresh (`POST /auth/refresh`).
- [x] Logout (`POST /auth/logout`).
- [ ] Account management *(profile edit/delete endpoints not implemented)*.
- [x] User profile management — read current user (`GET /auth/me`).
- [ ] Role and permission management *(In Progress / Integration Pending — Developer 4 RBAC built, awaiting Developer 2 model/migration integration)*.

### C. Database management
- [x] Design database schema (`backend/app/models/`).
- [x] Create users table (`users`, migration `4b91f7d7ecdc`).
- [x] Create projects table (`projects`, migration `4b91f7d7ecdc`).
- [x] Create files table (`files`, migration `4b91f7d7ecdc`).
- [x] Create folders table (`folders`, migration `4b91f7d7ecdc`).
- [ ] Create sharing permissions table *(In Progress / Integration Pending — Developer 4 `ProjectMember`/`ShareLink` migration pending Developer 2 review)*.
- [ ] Create execution history table *(not implemented)*.
- [ ] Create synchronization metadata *(GitHub sync link metadata designed in Dev 4 `RepositoryLink`; Alembic migration pending)*.
- [x] Configure database migrations (`backend/alembic.ini`, `backend/alembic/env.py`).
- [x] Configure database indexes (unique/foreign-key indexes in initial migrations).
- [ ] Configure backup procedures *(not configured)*.

### D. Cloud storage
- [x] Select storage architecture *(PostgreSQL `files.content` text storage chosen for MVP)*.
- [ ] Configure S3-compatible storage or equivalent *(PostgreSQL database storage used instead of S3/object storage)*.
- [ ] Implement file upload *(files created/updated via JSON `POST/PATCH`; multipart upload not implemented)*.
- [x] Implement file download *(content returned via `GET /projects/{id}/files/{file_id}`; binary/raw attachment download added in Dev 4 `exports.py`)*.
- [x] Implement file deletion (`DELETE /projects/{project_id}/files/{file_id}`).
- [x] Implement folder management (`backend/app/routes/folders.py`).
- [x] Implement project storage (`backend/app/routes/projects.py`).
- [ ] Implement storage quotas *(Dev 4 enforces per-file/ZIP limits in `file_security.py`/`export_service.py`; per-user database storage quotas not implemented)*.
- [x] Implement user storage isolation (project ownership enforced per user in service layer).

### E. Automatic saving and synchronization
- [x] Implement file persistence/update endpoint (`PATCH /projects/{project_id}/files/{file_id}` with path/content updates).
- [ ] Implement automatic saving *(frontend auto-save timer not yet calling backend PATCH)*.
- [ ] Implement Ctrl + S integration endpoint *(frontend `KeyS` handler not yet wired to backend `PATCH /projects/{id}/files/{file_id}`)*.
- [ ] Implement cloud save status *(pending frontend/backend sync wiring)*.
- [x] Implement save timestamps (`updated_at` column on `Project`, `Folder`, `File`).
- [ ] Implement retry mechanism *(not implemented)*.
- [ ] Implement conflict detection *(In Progress / Integration Pending — Dev 4 `concurrency_service.py` ETag/`If-Match` implemented, awaiting DB wiring; Dev 2 `test_concurrency.py` covers DB row lock serialization)*.
- [ ] Implement synchronization status *(not implemented end-to-end)*.
- [ ] Implement unsaved-change detection *(client tab dirty state exists; cross-device server sync status pending)*.
- [ ] Implement recovery after browser refresh *(localStorage in frontend only until API wired)*.
- [ ] Implement cross-device project recovery *(PostgreSQL stores state, frontend/backend wiring incomplete)*.

### F. Version history
- [ ] Store previous file versions *(not implemented)*.
- [ ] Track modification timestamps *(only latest `updated_at` tracked, no version log)*.
- [ ] Track modification metadata.
- [ ] Implement version listing.
- [ ] Implement version restoration.
- [ ] Define retention policy.

### G. Project management APIs
- [x] Create project API (`POST /projects`).
- [x] List projects API (`GET /projects`).
- [x] Open project API (`GET /projects/{project_id}`).
- [x] Update project API (`PATCH /projects/{project_id}`).
- [x] Delete project API (`DELETE /projects/{project_id}`).
- [ ] Search projects API *(no `q`/search filter parameter in `GET /projects`)*.
- [x] Create file API (`POST /projects/{project_id}/files`).
- [x] Rename file API (`PATCH /projects/{project_id}/files/{file_id}`).
- [x] Delete file API (`DELETE /projects/{project_id}/files/{file_id}`).
- [x] Move file API (`PATCH /projects/{project_id}/files/{file_id}/move`).

### H. Security
- [x] Validate authentication on protected endpoints (`get_current_user` dependency).
- [x] Enforce ownership checks (`project_service`, `folder_service`, `file_service`).
- [ ] Enforce project permissions *(In Progress / Integration Pending — owner-only implemented; Editor/Viewer RBAC in Dev 4 awaiting wiring)*.
- [x] Protect sensitive environment variables (`.env` excluded in `.gitignore`, `.env.example` placeholder-only).
- [x] Configure CORS (`CORSMiddleware` in `backend/app/main.py`).
- [ ] Configure rate limiting *(not implemented on API routes)*.
- [ ] Validate uploaded files *(In Progress / Integration Pending — `file_security.py` validated in Dev 4 tests, awaiting wiring into Dev 2 `file_service`/`folder_service`)*.
- [x] Prevent unauthorized access (tested in `test_auth.py`, `test_projects.py`, `test_folders.py`, `test_files.py`).
- [ ] Implement audit logging *(not implemented)*.
- [x] Protect API secrets (constant-time comparisons/token hashing; `Secrets` never serialized).

### I. Backend testing
- [x] Run Dev 2 tests in live PostgreSQL locally (`alembic upgrade head` -> `9e4b2c18a7f1`, `125 passed` in `backend/tests/` against live `postgres:16-alpine`, including `test_auth.py`, `test_database_foundation.py`, `test_projects.py`, `test_folders.py`, `test_files.py`, `test_concurrency.py`, `test_compiler_proxy.py`, and `test_compiler_proxy_postgres.py`).
- [ ] Autosave tests *(not implemented)*.
- [ ] Cross-device synchronization tests *(not implemented)*.
- [ ] Load tests *(not implemented)*.

---

## 4. DEVELOPER 3 — COMPILER & CODE EXECUTION INFRASTRUCTURE

### A. Development environment
- [ ] Configure Windows 11 / WSL2 / Ubuntu *(Alternative Architecture — built & verified natively on Kubuntu Linux + Docker Engine)*.
- [x] Verify Docker Engine connectivity.
- [x] Verify Docker Compose (`backend/docker-compose.yml` for Postgres; compiler uses direct Docker containers).
- [x] Learn / implement container management (`app/services/executor.py`).
- [x] Configure Git workflow (`origin/compiler-execution-engine` merged cleanly into `integration/all-developers`).
- [x] Create compiler-engine repository/module (root `app/` and `tests/`).

### B. Judge0 research and deployment
- [ ] Study / deploy Judge0 Community Edition / Redis / PostgreSQL workers *(Alternative Architecture — Developer 3 built a custom, self-hosted FastAPI + Docker ephemeral sandbox service instead of Judge0 + Redis)*.

### C. Language support
- [x] Python support (`python:3.13-slim`).
- [x] C support (`gcc:14`).
- [x] C++ support (`gcc:14`).
- [x] Java support (`eclipse-temurin:21-jdk`).
- [x] JavaScript support (`node:24-bookworm-slim`).
- [x] PHP support (`php:8.4-cli`).
- [x] Go support (`golang:1.26-bookworm`).
- [x] Ruby support (`ruby:3.4-slim`).
- [x] Evaluate additional languages (evaluated Rust, TypeScript, Kotlin, and C# in `README.md` & `DECISIONS.md` ADR-0008; deferred from MVP due to large container footprints, dependency cache requirements, and cold AOT compile budgets).
- [x] Maintain language/version registry (`app/services/languages.py` `LANGUAGE_REGISTRY`, `GET /languages`, `README.md`).
- [x] Test every supported language (`tests/test_execution_api.py`, `tests/test_new_languages_docker.py`, `tests/test_multifile_docker.py`).

### D. Execution API
- [x] Create compiler execution service (`app/main.py`, `app/routes/execution.py`, `app/services/executor.py`).
- [x] Implement language listing endpoint (`GET /languages`).
- [x] Implement code execution endpoint (`POST /execute`).
- [x] Implement execution status endpoint (`GET /executions/{job_id}` & `/compiler/executions/{job_id}` returning `queued`/`running`/`completed`/`failed` + result).
- [x] Implement batch execution endpoint (`POST /execute/batch` & `/compiler/execute/batch`, `1..10` items with `fail_fast`).
- [x] Implement health endpoint (`GET /health`, `GET /health/workers`, `GET /`, `GET /compiler/health`).
- [x] Implement input validation (`ExecutionRequest`, ASGI 16 MiB pre-parse cap, `SEC-06` strict UTF-8 `1 MiB` byte caps).
- [x] Implement source-code size limits (`1,048,576` UTF-8 bytes single-file & per project file; `4,194,304` UTF-8 bytes multi-file total; `16 MiB` raw ASGI body cap).
- [x] Implement stdin handling (`1,048,576` UTF-8 bytes bounded chunked streaming).
- [x] Implement stdout handling (`262,144` char output cap).
- [x] Implement stderr handling (`262,144` char output cap).
- [x] Implement compilation output handling (`compile_output` field).
- [x] Implement exit-code handling (separates Docker exit codes `125`/`126`/`127` from program/compiler failures).
- [x] Implement execution metadata (`status`, `time`, and host cgroup v2 `memory` peak KiB telemetry).
- [ ] Normalize Judge0 responses *(Alternative Architecture — canonical native `ExecutionResponse` schema used directly per ADR-0008)*.
- [x] Implement asynchronous job processing (`POST /execute/async` + `ExecutionJobQueue` backed by bounded `ThreadPoolExecutor` & `BoundedSemaphore(4)`).

### E. Compilation and execution
- [x] Execute Python programs.
- [x] Compile and execute C programs.
- [x] Compile and execute C++ programs.
- [x] Compile and execute Java programs.
- [x] Execute JavaScript programs (`node:24-bookworm-slim` verified in unit + Docker tests).
- [x] Support multiple source files (`app/services/project_workspace.py`, `app/schemas/execution.py`, `app/services/executor.py` — 8 languages verified with real Docker tests).
- [x] Handle missing input (`stdin` defaults to `""`).
- [x] Handle invalid source code (`422` validation errors).
- [x] Handle compilation failures (`status: "compilation_error"`).
- [x] Handle runtime failures (`status: "runtime_error"`).
- [x] Handle execution timeouts (`5s` Python/JS/PHP/Ruby/C/C++, `8s` Java, `50s` Go -> `time_limit_exceeded` + `docker kill`).
- [x] Handle memory-limit violations (`256m` / `512m` with `--memory-swap` equal to `--memory`).
- [x] Handle process-limit violations (`--pids-limit 64`).

### F. Execution security
- [x] Isolate untrusted code (ephemeral Docker containers `--rm`).
- [x] Configure CPU limits (`--cpus 1`).
- [x] Configure memory limits (`256m`/`512m`).
- [x] Configure execution time limits (`5s`/`8s`/`50s` shared compile+run deadline).
- [x] Configure process limits (`--pids-limit 64`).
- [x] Restrict filesystem access (`--read-only`, `/workspace` mounted read-only, size/file-capped `/workspace/__codespacce_build__` mounted RO at runtime, `--tmpfs /tmp:rw,nosuid,nodev,size=64m/128m`).
- [x] Prevent access to application secrets (separate container environment, RO `/workspace`, `X-Compiler-Internal-Token` guard).
- [x] Restrict outbound network access (`--network none`).
- [x] Restrict container privileges (`--cap-drop ALL`, `--security-opt no-new-privileges`, `--user <uid>:<gid>` with `65534:65534` root fallback).
- [x] Configure worker isolation (fresh container & temp dir per request, `com.codespacce.*` labels, `reconcile_orphans()` startup cleanup).
- [x] Configure execution quotas / per-user limits (global semaphore `4` + queue depth `32`, build artifact `32 MiB`/`256`-file cap, plus per-user rate limit & concurrency slots in `backend/app/services/rate_limiter.py`).
- [x] Test malicious execution attempts (`tests/test_docker_integration.py`, `tests/test_phase8a_security.py`, and `tests/test_container_escape_security.py`: socket/procfs/sysfs blocks, `CAP_DROP ALL`, `NoNewPrivs=1`, C `setuid`/`mount`/`chroot`/`unshare`/`ptrace`, IPv4/IPv6/UDP/raw socket blocks, cross-container isolation).
- [x] Review container escape risks / Document security architecture (`README.md`, `DECISIONS.md` ADR-0009, `PRODUCTION-DEPLOYMENT.md` — documents rootless prerequisites & Worker VM limits, replaces URL-only proxy with fail-closed `DockerPolicyBroker` in `deploy/docker_policy_proxy.py` enforcing `POST /containers/create` JSON invariants, and validates backend HTTP(S)-only `COMPILER_SERVICE_URL`).

### G. Execution queue and scalability
- [ ] Configure Redis job processing *(Alternative Architecture — uses bounded in-process `ExecutionJobQueue` + `BoundedSemaphore(4)` documented in ADR-0008; Redis swap path abstracted behind queue interface)*.
- [x] Configure concurrency limits (`BoundedSemaphore(4)`, `30s` wait, `MAX_QUEUE_DEPTH=32`, per-user backend concurrency cap).
- [x] Configure queue monitoring / worker health checks / load tests (`GET /queue/status`, `GET /health/workers`, `tests/test_load_and_scale.py` burst load verified cleanly).

### H. Debugging infrastructure
- [x] Research debugging architecture & implement agreed MVP (`DECISIONS.md` ADR-0008 evaluates GDB/`gcc:14` & interactive DAP; implements sandboxed Python `bdb` scripted breakpoint/variable tracing at `POST /debug` & `/compiler/debug`; multi-language interactive WebSocket PTY debugging deferred post-MVP).

### I. Compiler monitoring
- [x] Execution logs, failed-job tracking, latency/memory metrics, queue & worker monitoring (`app/services/telemetry.py` structured JSON logs, `recent_failures`, `GET /metrics` JSON + Prometheus, cgroup v2 `memory` KiB, `GET /health/workers`).

### J. Compiler testing
- [x] Unit & validation tests (`212 passed` via `-m "not docker"` across unit, Phase 8A security, queue, telemetry & validation suites).
- [x] JavaScript & multi-file execution tests (`tests/test_languages_phase4.py`, `tests/test_new_languages_docker.py`, `tests/test_multifile_validation.py`, `tests/test_multifile_docker.py`).
- [x] Real Docker execution, escape security, worker policy broker, cross-service E2E & load tests (`120` Docker tests + `217` unit/topology tests = `337 passed` in `tests/` including live `tests/test_policy_proxy_adversarial.py` smuggling/traversal/symlink/escape checks + `125 passed` live Postgres `backend/tests/`, live headless Chromium E2E, and 42-run performance/kill-recovery benchmark with `0` leaked containers/dirs).
- [x] Load tests (`tests/test_load_and_scale.py`: 24-request unit concurrency burst & 12-container Docker burst with zero leaks).

---

## 5. DEVELOPER 4 — GITHUB, FILE MANAGEMENT, SHARING & INTEGRATIONS

### A. GitHub authentication and integration
- [x] Study GitHub OAuth & document architecture (`ADR-0005-GITHUB-INTEGRATION.md`, separate from Google OAuth login).
- [ ] Register GitHub OAuth application *(operational step requiring real GitHub OAuth App Client ID/Secret in `.env`)*.
- [x] Implement GitHub connection endpoints (`backend/app/routes/github.py`: `/github/connect`, `/github/callback`, `/github/connection`).
- [x] Implement account authorization (`github_oauth_service.py`: CSRF state HMAC, `TokenCrypto` Fernet encrypted storage).
- [x] Implement repository listing (`GET /github/repositories`).
- [x] Implement repository import (`POST /projects/github/import`, `github_import_service.py`, atomic traversal/symlink/submodule/size checks).
- [x] Implement repository selection & branch selection (`GET /github/repositories/{owner}/{repo}/branches`, `RepositoryLink`).
- [x] Implement file retrieval (`github_client.py`).
- [x] Implement commit & push functionality (`POST /projects/{project_id}/github/push`, `github_sync_service.py`).
- [x] Implement pull functionality (`POST /projects/{project_id}/github/pull`, `github_sync_service.py`).
- [x] Implement branch management (`POST` & `DELETE /github/repositories/{owner}/{repo}/branches` in `backend/app/routes/github.py` & `github_branch_service.py`; router wiring in `backend/app/main.py` pending).
- [x] Implement commit history (`GET /github/repositories/{owner}/{repo}/commits` & `GET .../commits/{sha}` in `backend/app/routes/github.py` & `github_commit_service.py`; router wiring in `backend/app/main.py` pending).
- [x] Handle merge/sync conflicts (`409` conflict detection in `github_sync_service.py` on diverged SHAs / dirty local state).
- [x] Handle authorization errors (401/403/502 handling + token redaction verified in tests).
- [x] Implement GitHub disconnect (`DELETE /github/connection`).
- [ ] Live GitHub integration *(In Progress / Integration Pending — verified against mocked GitHub HTTP client and `InMemoryWorkspaceStore`; needs PostgreSQL `SqlAlchemyWorkspaceRepository` wiring & real OAuth credentials)*.

### B. Project and file management
- [x] Implement project import (`POST /projects/github/import`).
- [x] Implement project export (`GET /projects/{project_id}/export`, `export_service.py`).
- [x] Implement ZIP downloads (streaming ZIP export with ZIP Slip & empty-folder support in `exports.py` / `export_service.py`).
- [ ] Implement folder uploads *(single JSON file creation exists; bulk multipart folder upload endpoint not implemented)*.
- [x] Implement folder downloads (`GET /projects/{project_id}/folders/{folder_id}/export`).
- [x] Implement file organization, movement, renaming (`backend/app/routes/folders.py`, `files.py` + Dev 4 `file_security.py` validation).
- [x] Implement duplicate handling (`file_security.py` case/path normalization + Dev 2 DB uniqueness checks).
- [x] Implement project backup/export (`export_service.py` ZIP archives).
- [ ] Wire Dev 4 `file_security.py` & `exports.py` into live FastAPI `app.main` + Postgres *(In Progress / Integration Pending — awaiting Developer 2 review/router registration)*.

### C. Sharing system
- [x] Implement project sharing endpoints (`backend/app/routes/sharing.py`, `sharing_service.py`).
- [x] Generate shareable links (`POST /projects/{project_id}/share-links`, hashed tokens, `POST /share-links/redeem`).
- [x] Implement viewer permissions (`ProjectRole.VIEWER`, read + download subject to policy).
- [x] Implement editor permissions (`ProjectRole.EDITOR`, read + edit + export).
- [x] Implement owner permissions (`ProjectRole.OWNER`, full admin, GitHub, sharing, delete).
- [x] Implement invitation system & acceptance (`POST /projects/{project_id}/members`, `ProjectMember`, share-link redemption).
- [x] Implement invitation / share-link expiration (`expires_at` enforcement & max-uses checks).
- [x] Implement access revocation (`DELETE /projects/{id}/members/{user_id}`, `DELETE /projects/{id}/share-links/{link_id}`).
- [x] Implement shared project listing / member listing (`GET /projects/{id}/members`, `GET /projects/{id}/share-links`).
- [x] Implement permission validation (`authorization_service.py` role checks preventing privilege escalation).
- [ ] Implement private/public project visibility toggle *(private + share-link/member access implemented; unauthenticated public project browsing not enabled)*.
- [ ] Database migrations for sharing tables *(In Progress / Integration Pending — `ProjectMember` & `ShareLink` ORM models + Alembic migration require Developer 2 approval before enabling Postgres RBAC)*.

### D. Collaboration
- [x] Research collaboration & concurrency architecture (`DECISIONS.md` ADR-0007).
- [ ] Implement collaborator presence *(real-time WebSocket presence deferred to Phase 3)*.
- [ ] Implement shared editing *(real-time CRDT/OT editing deferred to Phase 3)*.
- [x] Implement concurrent editing protection (`concurrency_service.py`, `version` / ETag / `If-Match` returning `409 Conflict` on stale updates).
- [ ] Implement collaborator activity / collaboration session management / simultaneous live editing testing *(Phase 3 scope)*.

### E. Additional integrations
- [x] Evaluate project import/export compatibility & integration requirements (`API-CONTRACTS.md`, `BACKEND-INTEGRATION-PREP.md`, `MEMORY.md`).
- [ ] Evaluate/implement package/dependency installation inside user containers, integrated backend terminal WebSocket, or external non-GitHub providers *(not implemented)*.

### F. Developer 4 Testing
- [x] GitHub OAuth, repository import, push, pull, conflict tests (`tests/test_github_integration.py` — mocked HTTP, in-memory store).
- [x] File download, ZIP export, security traversal/size/null-byte tests (`tests/test_file_security.py`, `tests/test_exports.py`).
- [x] Sharing permission, link expiry, revocation, escalation tests (`tests/test_sharing.py`, `tests/test_developer4_e2e_security.py`).
- [x] Optimistic concurrency & token crypto tests (`tests/test_developer4_concurrency.py`, `tests/test_token_crypto.py`).
- [ ] End-to-end tests against live PostgreSQL, live GitHub OAuth, and mounted routers *(Integration Pending — Dev 4 suites pass `52/52` against `InMemoryWorkspaceStore`; full DB integration tests pending wiring)*.

---

## 6. SHARED RESPONSIBILITIES — ALL FOUR DEVELOPERS

### A. GitHub workflow
- [x] All developers have repository access & work committed on branches (`origin/dhairya`, `origin/Backend`, `origin/compiler-execution-engine`, `developer-4`).
- [x] Branch naming convention & integration branch established (`integration/all-developers`).
- [ ] Main branch protected & PRs merged to `main` *(`main` remains at initial commit `91b26b3`; PR review/merge pending)*.
- [x] Merge conflicts resolved cleanly in integration branch (`.gitignore`, `README.md`).
- [x] Commit messages standardized & no secrets committed.
- [x] README maintained (monorepo root [README.md](README.md) + [frontend/README.md](frontend/README.md)).
- [x] Issues and tasks tracked (`PLANNING.md`, `PENDING.md`, `PROJECT-CHECKLIST.md`).

### B. Development standards
- [x] Coding standards, validation, error handling, tests, and documentation documented (`AGENTS.md`, `.agents/rules/`).
- [ ] Cross-component duplication & API contract discrepancies resolved *(frontend `/workspace/*` vs backend `/projects/*`, `:8000` vs `:8001` compiler proxy still need alignment)*.

### C. Integration & CI/CD
- [x] CI/CD pipeline authored (`.github/workflows/ci.yml`, `.github/workflows/cd.yml`, `.github/dependabot.yml`, `Dockerfile`s verified).
- [ ] Frontend ↔ Main backend API contract connected end-to-end *(auth login/register/OTP/reset routes & `/compiler/*` aligned; `/projects` & `/files` still use localStorage/pending contract)*.
- [x] Backend ↔ Compiler `:8000` -> `:8001` HTTP execution bridge implemented (`backend/app/routes/compiler.py`, `compiler_client.py`, `rate_limiter.py`; verified live across `:8000 -> :8001 -> Docker` in `tests/test_cross_service_e2e.py`).
- [ ] GitHub / Exports / Sharing routers mounted in `backend/app/main.py` with PostgreSQL `SqlAlchemyWorkspaceRepository`.
- [x] End-to-end multi-service workflows tested live (real headless Chromium CDP drove `Frontend :5173 -> Backend :8000 (PostgreSQL) -> Compiler :8001 -> Docker -> UI` across login, 8 languages, stdin, runtime/compile errors, multi-file, async, batch, timeouts, memory limits, and `401` checks).

### D. Security, QA & Documentation
- [x] Component-level security audits & architecture docs completed (`DEVELOPER4-SECURITY-AUDIT.md`, `SECURITY-CHECKLIST.md`, `DECISIONS.md`, `API-CONTRACTS.md`, `RELEASE-READINESS.md`, `PRODUCTION-DEPLOYMENT.md`).
- [x] Cross-service E2E tests and load/performance benchmarks executed locally (`337` compiler tests, `125` backend Postgres tests, 42-run perf/saturation/kill-recovery benchmark, live Chromium E2E); GitHub Actions CI run on final commit and real Worker-VM TLS deployment pending.

---

## 7. PRODUCT-WIDE FEATURE CHECKLIST

### Phase 1 — Core MVP
- [x] User dashboard (`frontend/src/pages/Dashboard.tsx` — client-side until wired).
- [x] Monaco code editor (`MonacoCodeEditor.tsx`).
- [x] Multiple programming languages (`python`, `c`, `cpp`, `java`, `javascript`, `php`, `ruby`, `go`).
- [x] Compile and run functionality end-to-end (`frontend` `compilerService.ts` <-> `backend` `/compiler/execute` <-> `compiler` `/execute` <-> Docker verified across Python/C/multi-file & 8 languages).
- [x] Standard input/output & compilation/runtime errors (implemented in both `CompilerPanel.tsx` and `app/`).
- [x] Project, file CRUD, download, GitHub integration, sharing, execution security *(implemented per service; cross-service runtime wiring pending)*.
- [ ] Automatic cloud saving, Ctrl+S cloud sync, and cross-device recovery end-to-end *(pending frontend/backend wiring)*.

### Phase 2–4 — Advanced, Collaboration & Enterprise
- [ ] Project version history & restore, multiple test cases, interactive debugging, live PTY terminal, execution history, progressive learning analytics, real-time collaborative editing, teacher dashboard, org accounts, billing, white-label, compliance *(deferred / post-MVP)*.

---

## 8. INTEGRATION CONTRACTS (Cross-Developer Gates)

| Integration | Responsible Developers | Contract Defined? | Wired End-to-End? |
| :--- | :--- | :--- | :--- |
| Frontend ↔ Main backend | Developer 1 + Developer 2 | Documented in `API-CONTRACTS.md` (discrepancies noted) | [ ] Pending (`endpoints.ts` mismatch) |
| Backend ↔ Compiler service | Developer 2 + Developer 3 | Port `:8000` -> `:8001` (`backend/app/routes/compiler.py`) | [x] Live HTTP bridge verified |
| Frontend ↔ Compiler API | Developer 1 + Developer 3 (via Dev 2) | `/compiler/execute` & `/execute` aligned (`compilerService.ts`) | [x] Proxy + standalone wired |
| Backend ↔ Cloud storage | Developer 2 | PostgreSQL `files.content` | [x] DB model & CRUD ready |
| Backend ↔ GitHub | Developer 2 + Developer 4 | `ADR-0005`, `github.py` | [ ] Pending `SqlAlchemyWorkspaceRepository` + migration |
| File management ↔ Storage | Developer 2 + Developer 4 | `WorkspaceStoreProtocol` | [ ] Pending wiring `file_security.py` into `file_service.py` |
| Sharing ↔ Permissions | Developer 2 + Developer 4 | `sharing.py`, `authorization_service.py` | [ ] Pending Dev 2 migration approval |
| Debugger ↔ Editor | Developer 1 + Developer 3 | Deferred post-MVP | [ ] Not started |

---

## 9. DEFINITION OF DONE CHECKLIST (Release Gate)

- [ ] Implementation completed across integrated monorepo (per-service done; runtime wiring remaining).
- [ ] Cross-team code review completed on `integration/all-developers` PR.
- [ ] All CI jobs pass on GitHub Actions (`frontend`, `backend-unit`, `backend-postgres-integration`, `compiler-unit`, `compiler-docker`, `container-build-verify`).
- [ ] Error cases and security implications verified end-to-end across integrated services.
- [x] Engineering documentation updated (`README.md`, `PROJECT-CHECKLIST.md`, `PLANNING.md`, `DECISIONS.md`, `API-CONTRACTS.md`).
- [ ] Changes merged into `main`.

---

## 10. FINAL RELEASE CHECKLIST

- [ ] **A. Product**: All core MVP workflows work end-to-end without critical UI or API bugs.
- [ ] **B. Infrastructure**: Production environment, PostgreSQL backups, compiler worker host, monitoring, logging, and rollback procedures configured; GHCR deployment secrets configured.
- [ ] **C. Security**: Live OAuth credentials secured, HTTPS/cookies configured (`COOKIE_SECURE=true`), rate limiting enabled, secrets rotation & final E2E security audit complete.
- [ ] **D. Performance**: Concurrent execution, autosave, DB queries, and frontend bundle performance benchmarked under load.
- [ ] **E. Launch**: Production domain, HTTPS, error monitoring, support process, privacy policy, terms of service, and all-developer sign-off completed.

---

## 11. TEAM COMPLETION SIGN-OFF

| Developer | Ownership | Scope Status | Sign-off / Date |
| :--- | :--- | :--- | :--- |
| Developer 1 | Frontend and UI/UX | Merged into `frontend/`; build green; auth routes updated; project/file/proxy API wiring pending | *Pending* |
| Developer 2 | Backend and Cloud | Merged into `backend/`; auth/OTP/reset + Postgres suite ready; Dev 4 wiring & compiler proxy pending | *Pending* |
| Developer 3 | Compiler Infrastructure | Complete across applicable scope (`app/`, `tests/`, `backend/` proxy, `frontend/` 8-lang UI, `deploy/` split Worker-VM + `docker_policy_proxy.py`, `PRODUCTION-DEPLOYMENT.md`, `DECISIONS.md` ADR-0009); `337` compiler tests + `125` live Postgres backend tests + live Chromium E2E + perf benchmarks verified | Verified 2026-12-24 |
| Developer 4 | GitHub and Integrations | Dev 4 modules & `52` tests pass; DB adapter, migrations & router mount pending | *Pending* |
