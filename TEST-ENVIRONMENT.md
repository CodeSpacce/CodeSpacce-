# CodeSpacce — Developer 4 Test Environment Guide

- **Prepared on**: 2026-12-20
- **Branch**: `developer-4` (`c4d1fad`)
- **Isolated Python Environment**: `/tmp/codespacce-inspect/.venv` (`Python 3.12.15`, managed with `uv 0.13.0`)

---

## 1. Verified Package Baseline (`/tmp/codespacce-inspect/.venv`)
Installed from `origin/Backend:backend/requirements.txt` (commit `84ea0a7`):
- `fastapi==0.168.3`, `starlette==1.11.2`, `uvicorn==0.58.0`
- `pydantic==2.14.4`, `pydantic-settings==2.16.4`
- `SQLAlchemy==2.0.59`, `alembic==1.20.1`, `psycopg==3.3.10`, `psycopg-binary==3.3.10`, `pg8000==1.31.8`
- `cryptography==51.0.1`, `PyJWT==2.15.1`, `python-dotenv==1.2.4`
- `pytest==9.2.0`, `httpx==0.29.0`, `anyio==4.16.0`

> System `/usr/bin/python3` (`3.14.4`) has no `pytest` or backend dependencies installed; no repository-level `.venv` was created.

---

## 2. Namespace Isolation Rule (`app` vs `backend/app`)
Both the Compiler Engine (`CodeSpacce-/app/`) and the Backend (`CodeSpacce-/backend/app/`) define a top-level Python package named `app`.
- **Never** run `pytest` from `CodeSpacce-/` without scoping test paths, and **never** put both `.` and `./backend` on `PYTHONPATH` in the same process.

---

## 3. Repeatable Test Commands

### A. Developer 4 Backend Unit & FastAPI Route Suites (No PostgreSQL, No Docker, No Network)
```bash
cd backend && \
PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=. \
/tmp/codespacce-inspect/.venv/bin/python -m pytest -v -p no:cacheprovider tests/
```

### B. Compiler Engine Safe Unit & Validation Baseline (No Docker)
```bash
# Run from the repository root
PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=. \
/tmp/codespacce-inspect/.venv/bin/python -m pytest -v -p no:cacheprovider \
  tests/test_execution_route.py tests/test_execution_validation.py \
  -k "not test_missing_stdin_uses_default_value"
```

### C. Blocked Until Post-Merge Approval & Infrastructure Startup
1. **Docker Compiler Integration Tests** (`tests/test_execution_api.py` + `test_missing_stdin_uses_default_value` — 19 tests): Requires approval to run sibling compiler Docker containers.
2. **Developer 2 PostgreSQL Backend Tests** (`origin/Backend:backend/tests/` — 34 DB-backed tests): Requires merging `origin/Backend`, creating untracked `backend/.env`, starting `postgres:16-alpine` via `backend/docker-compose.yml`, and running `alembic upgrade head`.
