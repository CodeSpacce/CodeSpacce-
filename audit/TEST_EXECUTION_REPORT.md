# CodeSpacce — Test Execution & Verification Report

- **Audit Date:** 2026-12-23
- **Audited Branch / Commit:** `integration/all-developers` @ `f06af6b`
- **Host Environment:** Windows native host, Python `3.14.7` (`venv\Scripts\python.exe`), `pytest 9.2.0`
- **Environment Constraints Observed:** Docker Desktop daemon stopped (`docker info` exit `1`), PostgreSQL `:5432` stopped, Redis `:6379` unused, Vite/Backend/Compiler dev servers not running (`netstat` empty on `:5173`, `:8000`, `:8001`, `:5432`, `:6379`). Zero code edits, zero secret reads/prints, zero DB/Docker mutations performed.

---

## 1. Summary Matrix of Executed Checks

| Stack Tier | Command / Check | Collected / Total | Passed | Failed | Skipped / Deselected | Env-Blocked | Exit / Status |
|---|---|---:|---:|---:|---:|---:|---|
| **Frontend (Dev 1)** | `npx tsc --noEmit` | Typecheck | Pass | 0 | 0 | 0 | **PASS** (exit `0`) |
| **Frontend (Dev 1)** | `npm run build` | `3403` modules | Pass | 0 | 0 | 0 | **PASS** (exit `0`, `3.10s`) |
| **Frontend Automated Tests** | Test runner inspect ([`frontend/package.json`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/package.json)) | `0` tests | 0 | 0 | 0 | 0 | **NONE EXIST** (`0` scripts/files) |
| **Backend Syntax / Schema** | `python -m compileall -q app` + OpenAPI + Mappers + Alembic | `21` routes, `7` tables, `1` head | Pass | 0 | 0 | 0 | **PASS** (head `9e4b2c18a7f1`) |
| **Dev 2 Non-DB Unit Tests** | `pytest` non-DB subset ([`backend/tests/`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/tests/test_database_foundation.py)) | `8` | `8` | `0` | `0` | `0` | **PASS** (`0.20s`) |
| **Dev 2 Postgres Probe** | `pytest tests/test_database_foundation.py` (`9`) & `test_auth.py` probe | `58` DB tests total | (`8` above) | *(probe)* `3` | `0` | **`58`** | **ENV-BLOCKED** (`:5432` refused) |
| **Dev 4 Unit & Mocked Tests** | `pytest` `7` Dev 4 files (`InMemoryWorkspaceStore` + `MockTransport`) | `52` | **`52`** | `0` | `0` | `0` | **PASS** (`2.80s`) |
| **Compiler Syntax & OpenAPI** | `python -m compileall -q app` + `app.routes` | `4` paths | Pass | 0 | 0 | 0 | **PASS** (exit `0`) |
| **Compiler Non-Docker Suite** | `pytest tests -v -p no:cacheprovider -m "not docker"` | `294` total (`199` selected) | **`184`** | **`15`** | **`95`** (`-m docker`) | *(in deselected)* | **FAIL** (exit `1`, `11.56s`) |
| **Compiler Docker Suite** | `docker info` + `-m docker` (`4` files) | `95` | `0` | `0` | **`95`** | **`95`** | **ENV-BLOCKED** (`docker info` `1`) |
| **Repo & CI Hygiene** | PyYAML `.github/workflows/*.yml` + `git grep` conflict markers + JSON validate | `2` YAML, `6` JSON | Pass | 0 | 0 | 0 | **PASS** (exit `0` YAML; `CONFLICT_EXIT=1`) |

---

## 2. Frontend (Developer 1) Details

- **`npx tsc --noEmit`:** Exited `0`.
- **`npm run build`:** Exited `0`, transformed `3403` modules in `3.10s`.
  - Emitted large chunks: `monaco-core-COMDlEq4.js` (`4,071.87 kB` raw / `1,039.70 kB` gzip), `ts.worker-6C4636xT.js` (`6,963.02 kB`), `css.worker-nWQAViWU.js` (`1,115.22 kB`), `html.worker-D63v4V74.js` (`780.46 kB`), `index-eiTO6Wnl.js` (`386.86 kB`), `Workspace-C_cxCP8e.js` (`160.04 kB`).
- **Automated Tests:** Zero Vitest, Jest, React Testing Library, Playwright, or Lighthouse tests exist in [`frontend/`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/frontend/package.json). Browser responsive & live E2E flows could not be verified automatically in this audit.

---

## 3. Backend (Developer 2 + Developer 4) Details

> **Namespace Caution:** Backend tests must execute inside `backend/` with `PYTHONPATH=.` because both root [`app/`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/app/main.py) and [`backend/app/`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/app/main.py) use top-level package `app`.

### Collected Inventory (`118` Total Tests Across `13` Files)

| File | Owner | Total | Executed Safe & Passed | Env-Blocked (`:5432`) | Backing Store Used |
|---|---|---:|---:|---:|---|
| [`backend/tests/test_auth.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/tests/test_auth.py) | Dev 2 | 44 | 2 | 42 | Non-DB (`2`); PostgreSQL (`42`) |
| [`backend/tests/test_database_foundation.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/tests/test_database_foundation.py) | Dev 2 | 9 | 5 | 4 | Config/schema (`5`); PostgreSQL (`4`) |
| [`backend/tests/test_folders.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/tests/test_folders.py) | Dev 2 | 5 | 1 | 4 | Error map (`1`); PostgreSQL (`4`) |
| [`backend/tests/test_files.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/tests/test_files.py) | Dev 2 | 3 | 0 | 3 | PostgreSQL (`3`) |
| [`backend/tests/test_projects.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/tests/test_projects.py) | Dev 2 | 3 | 0 | 3 | PostgreSQL (`3`) |
| [`backend/tests/test_concurrency.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/tests/test_concurrency.py) | Dev 2 | 2 | 0 | 2 | PostgreSQL (`2`) |
| [`backend/tests/test_file_security.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/tests/test_file_security.py) | Dev 4 | 28 | 28 | 0 | Pure Python / unit |
| [`backend/tests/test_github_integration.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/tests/test_github_integration.py) | Dev 4 | 12 | 12 | 0 | `InMemoryWorkspaceStore` + `MockTransport` |
| [`backend/tests/test_exports.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/tests/test_exports.py) | Dev 4 | 4 | 4 | 0 | `InMemoryWorkspaceStore` |
| [`backend/tests/test_sharing.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/tests/test_sharing.py) | Dev 4 | 3 | 3 | 0 | `InMemoryWorkspaceStore` |
| [`backend/tests/test_token_crypto.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/tests/test_token_crypto.py) | Dev 4 | 3 | 3 | 0 | Pure cryptography unit |
| [`backend/tests/test_developer4_concurrency.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/tests/test_developer4_concurrency.py) | Dev 4 | 1 | 1 | 0 | `InMemoryWorkspaceStore` |
| [`backend/tests/test_developer4_e2e_security.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/backend/tests/test_developer4_e2e_security.py) | Dev 4 | 1 | 1 | 0 | `InMemoryWorkspaceStore` |
| **Total Backend** | **Dev 2 + Dev 4** | **118** | **60 (`8` D2 + `52` D4)** | **58 (Dev 2 DB)** | |

### FastAPI / SQLAlchemy / Alembic Structural Checks
- OpenAPI Routes (`backend/app/main.py`): **`21`** registered paths (`/`, `/health`, `/health/db`, `11` `/auth/*`, `2` `/projects*`, `2` `/projects/{project_id}/folders*`, `3` `/projects/{project_id}/files*`). **Zero** `/github/*`, `/export*`, `/sharing*`, or `/compiler/*` paths mounted.
- SQLAlchemy `configure_mappers()`: **PASSED** (`7` tables: `auth_sessions`, `email_verification_otps`, `files`, `folders`, `password_reset_tokens`, `projects`, `users`).
- Alembic: Single head `9e4b2c18a7f1` (`4b91f7d7ecdc` -> `2d1ed3c9b8ee` -> `7c3a9f10b4e2` -> `9e4b2c18a7f1`). Live `alembic upgrade head` blocked by stopped `:5432`.

---

## 4. Compiler Engine (Developer 3) Details

### Per-File Inventory & Exact Results (`294` Total Tests Across `11` Files)

| File | Total | Passed | Failed (Windows) | Deselected (`-m docker`) | Scope |
|---|---:|---:|---:|---:|---|
| [`tests/test_bounded_capture.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/tests/test_bounded_capture.py) | 9 | 9 | 0 | 0 | Bounded stdout/stderr/stdin pipes |
| [`tests/test_cleanup_lifecycle.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/tests/test_cleanup_lifecycle.py) | 26 | 18 | **8** | 0 | Kill escalation & temp workspace cleanup |
| [`tests/test_execution_route.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/tests/test_execution_route.py) | 10 | 10 | 0 | 0 | Route language dispatch (`8` langs) |
| [`tests/test_execution_validation.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/tests/test_execution_validation.py) | 19 | 19 | 0 | 0 | Pydantic schema & validation caps |
| [`tests/test_executor_failures.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/tests/test_executor_failures.py) | 34 | 34 | 0 | 0 | Mocked Docker errors & command security flags |
| [`tests/test_languages_phase4.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/tests/test_languages_phase4.py) | 39 | 35 | **4** | 0 | JS, PHP, Ruby, Go specs & unit failures |
| [`tests/test_multifile_validation.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/tests/test_multifile_validation.py) | 62 | 59 | **3** | 0 | Multi-file schemas & materialization |
| [`tests/test_docker_integration.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/tests/test_docker_integration.py) | 5 | 0 | 0 | **5** | Live Docker isolation, OOM, PIDs, tmpfs |
| [`tests/test_execution_api.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/tests/test_execution_api.py) | 30 | 0 | 0 | **30** | Live Docker execution Python/C/C++/Java |
| [`tests/test_multifile_docker.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/tests/test_multifile_docker.py) | 32 | 0 | 0 | **32** | Live Docker multi-file across 8 languages |
| [`tests/test_new_languages_docker.py`](file:///c:/Users/HP/OneDrive/Desktop/CodeSpacce-/tests/test_new_languages_docker.py) | 28 | 0 | 0 | **28** | Live Docker JS/PHP/Ruby/Go isolation |
| **Total Compiler** | **294** | **184** | **15** | **95** | |

### Exact `15` Failed Tests Observed (`-m "not docker"` on Windows Python `3.14.7`)
1. `tests/test_cleanup_lifecycle.py::test_cli_exits_naturally_after_docker_kill_no_escalation` (`os.killpg` missing on Windows)
2. `tests/test_cleanup_lifecycle.py::test_cli_remains_alive_and_requires_escalation` (`os.killpg` missing)
3. `tests/test_cleanup_lifecycle.py::test_docker_cleanup_command_failure_preserves_timeout` (`os.killpg` missing)
4. `tests/test_cleanup_lifecycle.py::test_process_exits_before_escalation_handles_process_lookup_error` (`os.killpg` missing)
5. `tests/test_cleanup_lifecycle.py::test_reader_writer_threads_terminate_cleanly_after_timeout_cleanup` (`os.killpg` missing)
6. `tests/test_cleanup_lifecycle.py::test_semaphore_released_exactly_once_on_cleanup_failure` (`os.killpg` missing)
7. `tests/test_cleanup_lifecycle.py::test_concurrent_executions_clean_only_exact_owned_containers` (`os.killpg` missing)
8. `tests/test_cleanup_lifecycle.py::test_managed_workspace_symlink_leaves_external_sentinel_untouched` (Windows `WinError 1314` symlink privilege not held)
9. `tests/test_languages_phase4.py::test_new_languages_timeout_and_cleanup_release_semaphore[execute_javascript-5.0]` (`os.killpg` missing)
10. `tests/test_languages_phase4.py::test_new_languages_timeout_and_cleanup_release_semaphore[execute_php-5.0]` (`os.killpg` missing)
11. `tests/test_languages_phase4.py::test_new_languages_timeout_and_cleanup_release_semaphore[execute_ruby-5.0]` (`os.killpg` missing)
12. `tests/test_languages_phase4.py::test_new_languages_timeout_and_cleanup_release_semaphore[execute_go-50.0]` (`os.killpg` missing)
13. `tests/test_multifile_validation.py::test_workspace_materialization_containment_permissions_and_symlink_rejection` (`project_workspace.py:401` `os.O_DIRECTORY` missing on Windows)
14. `tests/test_multifile_validation.py::test_multifile_cleanup_and_semaphore_release_on_failures` (`os.killpg` / `os.O_DIRECTORY` on Windows)
15. `tests/test_multifile_validation.py::test_multifile_and_singlefile_unit_concurrency_isolation` (`threading.BrokenBarrierError` caused by `os.O_DIRECTORY` crash in peer worker thread)

---

## 5. CI/CD, Git & Config Hygiene Checks

- **PyYAML validation:** `YAML_OK ['.github/workflows/cd.yml', '.github/workflows/ci.yml']` (exit `0`).
- **Conflict marker grep (`git grep -nE "^(<<<<<<<|=======|>>>>>>>)" -- . ":!audit"`):** Exit `1` (zero unresolved Git merge conflict markers in repo).
- **JSON validation:** All `6` JSON configuration files valid.
- **Working Tree State:** Only prior local modification is `M run_all.bat` (`HEAD` at `f06af6b` contains all remote developer branch commits cleanly).
