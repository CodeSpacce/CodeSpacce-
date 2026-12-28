#!/usr/bin/env bash
set -euo pipefail

# CodeSpacce — Linux Launcher (PostgreSQL + Backend + Compiler Engine + Frontend)
# Usage:
#   ./run_all.sh           Start all services (bootstraps venvs/deps/env if missing)
#   ./run_all.sh --no-db   Skip Docker PostgreSQL and Alembic migrations
#   ./run_all.sh --check   Validate prerequisites and paths without starting services
#   ./run_all.sh --help    Show this help message

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
FRONTEND_DIR="$ROOT_DIR/frontend"
LOG_DIR="${TMPDIR:-/tmp}/codespacce-run"

SKIP_DB=0
CHECK_ONLY=0

for arg in "$@"; do
  case "$arg" in
    --no-db)
      SKIP_DB=1
      ;;
    --check)
      CHECK_ONLY=1
      ;;
    -h|--help)
      sed -n '3,9p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      echo "Run './run_all.sh --help' for usage." >&2
      exit 2
      ;;
  esac
done

pick_python() {
  if command -v python3.12 >/dev/null 2>&1; then
    command -v python3.12
  elif [ -x "$HOME/.local/bin/python3.12" ]; then
    echo "$HOME/.local/bin/python3.12"
  elif command -v python3 >/dev/null 2>&1; then
    command -v python3
  else
    return 1
  fi
}

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "[ERROR] Missing required command: $1" >&2
    return 1
  fi
}

PYTHON_BIN="$(pick_python || true)"
if [ -z "$PYTHON_BIN" ]; then
  echo "[ERROR] Python 3.12+ (or python3) was not found in PATH." >&2
  exit 1
fi

require_cmd node
require_cmd npm

if [ "$SKIP_DB" -eq 0 ]; then
  require_cmd docker
fi

if [ "$CHECK_ONLY" -eq 1 ]; then
  echo "[OK] Root directory: $ROOT_DIR"
  echo "[OK] Python:         $PYTHON_BIN ($($PYTHON_BIN --version 2>&1))"
  echo "[OK] Node / npm:     $(node -v) / $(npm -v)"
  if command -v docker >/dev/null 2>&1; then
    echo "[OK] Docker:         $(docker --version)"
  fi
  exit 0
fi

mkdir -p "$LOG_DIR"

create_and_install_venv() {
  local venv_dir="$1"
  local req_file="$2"
  local label="$3"

  if [ ! -x "$venv_dir/bin/python" ]; then
    echo "[$label] Creating virtual environment at $venv_dir ..."
    if command -v uv >/dev/null 2>&1; then
      uv venv --python "$PYTHON_BIN" "$venv_dir"
    else
      "$PYTHON_BIN" -m venv "$venv_dir"
    fi
  fi

  if [ ! -x "$venv_dir/bin/uvicorn" ]; then
    echo "[$label] Installing dependencies from $req_file ..."
    if command -v uv >/dev/null 2>&1; then
      uv pip install --python "$venv_dir/bin/python" -r "$req_file"
    else
      "$venv_dir/bin/python" -m pip install --upgrade pip
      "$venv_dir/bin/pip" install -r "$req_file"
    fi
  fi
}

# 1. Bootstrap Python virtual environments (kept isolated due to shared 'app' package name)
create_and_install_venv "$BACKEND_DIR/.venv" "$BACKEND_DIR/requirements.txt" "Backend"
create_and_install_venv "$ROOT_DIR/.venv" "$ROOT_DIR/requirements.txt" "Compiler"

# 2. Bootstrap frontend Node dependencies
if [ ! -d "$FRONTEND_DIR/node_modules" ]; then
  echo "[Frontend] Installing npm dependencies ..."
  (cd "$FRONTEND_DIR" && npm ci --no-audit --no-fund)
fi

# 3. Ensure backend/.env exists for local development (never committed)
if [ ! -f "$BACKEND_DIR/.env" ] && [ -f "$BACKEND_DIR/.env.example" ]; then
  echo "[Backend] Creating backend/.env from backend/.env.example ..."
  cp "$BACKEND_DIR/.env.example" "$BACKEND_DIR/.env"
fi

# 4. Start PostgreSQL and run Alembic migrations
if [ "$SKIP_DB" -eq 0 ]; then
  if ! docker info >/dev/null 2>&1; then
    echo "[ERROR] Docker daemon is not running. Start Docker (e.g. 'sudo systemctl start docker') or re-run with '--no-db'." >&2
    exit 1
  fi

  echo "[PostgreSQL] Starting postgres container ..."
  (cd "$BACKEND_DIR" && docker compose up -d postgres)

  pg_user="platform_user"
  pg_db="coding_platform"
  if [ -f "$BACKEND_DIR/.env" ]; then
    env_user="$(grep -E '^POSTGRES_USER=' "$BACKEND_DIR/.env" | tail -n1 | cut -d= -f2- | tr -d '\r"' || true)"
    env_db="$(grep -E '^POSTGRES_DB=' "$BACKEND_DIR/.env" | tail -n1 | cut -d= -f2- | tr -d '\r"' || true)"
    [ -n "$env_user" ] && pg_user="$env_user"
    [ -n "$env_db" ] && pg_db="$env_db"
  fi

  echo "[PostgreSQL] Waiting for database readiness ..."
  ready=0
  for _ in $(seq 1 30); do
    if docker exec coding_platform_postgres pg_isready -U "$pg_user" -d "$pg_db" >/dev/null 2>&1; then
      ready=1
      break
    fi
    sleep 1
  done

  if [ "$ready" -ne 1 ]; then
    echo "[ERROR] PostgreSQL did not become ready within 30s." >&2
    exit 1
  fi

  echo "[Backend] Running Alembic migrations ..."
  (cd "$BACKEND_DIR" && "$BACKEND_DIR/.venv/bin/alembic" upgrade head)
fi

PIDS=()

cleanup() {
  local exit_code=$?
  if [ "${#PIDS[@]}" -gt 0 ]; then
    echo ""
    echo "[CodeSpacce] Stopping services ..."
    for pid in "${PIDS[@]}"; do
      if kill -0 "$pid" >/dev/null 2>&1; then
        kill "$pid" >/dev/null 2>&1 || true
      fi
    done
    wait "${PIDS[@]}" 2>/dev/null || true
  fi
  exit "$exit_code"
}

trap cleanup INT TERM EXIT

echo "[Backend] Starting FastAPI backend on http://localhost:8000 ..."
(
  cd "$BACKEND_DIR"
  exec env PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=. \
    "$BACKEND_DIR/.venv/bin/uvicorn" app.main:app --host 127.0.0.1 --port 8000 --reload \
    >"$LOG_DIR/backend.log" 2>&1
) &
PIDS+=($!)

echo "[Compiler] Starting Compiler Engine on http://localhost:8001 ..."
compiler_internal_token="${COMPILER_INTERNAL_TOKEN:-}"
if [ -z "$compiler_internal_token" ] && [ -f "$BACKEND_DIR/.env" ]; then
  compiler_internal_token="$(grep -E '^COMPILER_INTERNAL_TOKEN=' "$BACKEND_DIR/.env" | tail -n1 | cut -d= -f2- | tr -d "\r'\"" || true)"
fi
(
  cd "$ROOT_DIR"
  exec env PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=. \
    COMPILER_INTERNAL_TOKEN="$compiler_internal_token" \
    "$ROOT_DIR/.venv/bin/uvicorn" app.main:app --host 127.0.0.1 --port 8001 --reload \
    >"$LOG_DIR/compiler.log" 2>&1
) &
PIDS+=($!)

echo "[Frontend] Starting Vite dev server on http://localhost:5173 ..."
(
  cd "$FRONTEND_DIR"
  exec env VITE_API_BASE_URL="${VITE_API_BASE_URL:-http://localhost:8000}" \
    VITE_COMPILER_API_BASE_URL="${VITE_COMPILER_API_BASE_URL:-http://localhost:8001}" \
    npm run dev -- --host localhost --port 5173 \
    >"$LOG_DIR/frontend.log" 2>&1
) &
PIDS+=($!)

sleep 2

echo ""
echo "=========================================================="
echo " CodeSpacce services are running:"
echo "   Frontend : http://localhost:5173"
echo "   Backend  : http://localhost:8000/docs"
echo "   Compiler : http://localhost:8001/docs"
echo " Logs:"
echo "   $LOG_DIR/frontend.log"
echo "   $LOG_DIR/backend.log"
echo "   $LOG_DIR/compiler.log"
echo " Press Ctrl+C to stop all services."
echo "=========================================================="

wait
