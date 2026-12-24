"""True cross-service live HTTP E2E integration test: Backend (:8000) -> Compiler (:8001) -> Docker."""

import os
from pathlib import Path
import socket
import subprocess
import sys
import time

import httpx
import pytest

pytestmark = pytest.mark.docker

REPO_ROOT = Path(__file__).resolve().parents[1]
BACKEND_PYTHON = REPO_ROOT / "backend" / ".venv" / "bin" / "python"


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _wait_ready(url: str, timeout: float = 10.0) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            r = httpx.get(url, timeout=1.0)
            if r.status_code == 200:
                return
        except httpx.RequestError:
            pass
        time.sleep(0.1)
    raise TimeoutError(f"Service did not become ready at {url}")


def test_cross_service_backend_to_compiler_real_docker_http_pipeline():
    if not BACKEND_PYTHON.exists():
        pytest.skip("backend/.venv not available in this environment")

    compiler_port = _free_port()
    token = "e2e-live-cross-service-token"

    compiler_env = {
        **os.environ,
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTHONPATH": str(REPO_ROOT),
        "COMPILER_INTERNAL_TOKEN": token,
    }
    compiler_proc = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            "app.main:app",
            "--host",
            "127.0.0.1",
            "--port",
            str(compiler_port),
        ],
        cwd=str(REPO_ROOT),
        env=compiler_env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )

    try:
        _wait_ready(f"http://127.0.0.1:{compiler_port}/health")

        # Direct call without X-Compiler-Internal-Token is blocked cleanly (401)
        unauth = httpx.post(
            f"http://127.0.0.1:{compiler_port}/execute",
            json={"language": "python", "source_code": "print(1)"},
            timeout=5.0,
        )
        assert unauth.status_code == 401

        # Drive actual Backend FastAPI proxy against the live Compiler HTTP server via backend/.venv
        script = r"""
import os
from types import SimpleNamespace
from unittest.mock import MagicMock
from fastapi.testclient import TestClient
from app.database import Settings, get_db, get_settings
from app.main import app
from app.routes.auth import get_current_user

cfg = Settings(
    _env_file=None,
    postgres_password="unused",
    jwt_secret_key="e2e-jwt-secret-key-at-least-32-characters-long",
    compiler_service_url=f"http://127.0.0.1:{os.environ['_E2E_PORT']}",
    compiler_internal_token=os.environ["_E2E_TOKEN"],
    compiler_timeout_seconds=95.0,
)
app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=77, name="E2E", email="e2e@example.com")
app.dependency_overrides[get_db] = lambda: MagicMock()
app.dependency_overrides[get_settings] = lambda: cfg

client = TestClient(app)

langs = client.get("/compiler/languages")
assert langs.status_code == 200, langs.text
assert set(langs.json()["languages"]) == {"python", "c", "cpp", "java", "javascript", "php", "ruby", "go"}

py = client.post("/compiler/execute", json={"language": "python", "source_code": "print('bridge:' + input())", "stdin": "ok\n"})
assert py.status_code == 200, py.text
assert py.json()["status"] == "accepted"
assert py.json()["stdout"].strip() == "bridge:ok"
assert isinstance(py.json()["memory"], int) and py.json()["memory"] > 0

c_mf = client.post("/compiler/execute", json={
    "language": "c",
    "entry_point": "main.c",
    "files": [
        {"path": "main.c", "content": '#include <stdio.h>\nint add(int,int);\nint main(){ printf("%d\\n", add(20,22)); return 0; }'},
        {"path": "math.c", "content": "int add(int a,int b){ return a+b; }"}
    ],
})
assert c_mf.status_code == 200, c_mf.text
assert c_mf.json()["status"] == "accepted"
assert c_mf.json()["stdout"].strip() == "42"

dbg = client.post("/compiler/debug", json={"language": "python", "source_code": "x = 6\ny = x * 7\nprint(y)\n", "breakpoints": [2, 3]})
assert dbg.status_code == 200, dbg.text
assert dbg.json()["events"][1]["locals"]["y"] == "42"
print("CROSS_SERVICE_E2E_OK")
"""
        backend_env = {
            **os.environ,
            "PYTHONDONTWRITEBYTECODE": "1",
            "PYTHONPATH": str(REPO_ROOT / "backend"),
            "DATABASE_URL": "postgresql+psycopg://ci:ci@127.0.0.1:5432/unused",
            "_E2E_PORT": str(compiler_port),
            "_E2E_TOKEN": token,
        }
        res = subprocess.run(
            [str(BACKEND_PYTHON), "-c", script],
            cwd=str(REPO_ROOT / "backend"),
            env=backend_env,
            capture_output=True,
            text=True,
            timeout=60.0,
        )
        assert res.returncode == 0, f"STDOUT:\n{res.stdout}\nSTDERR:\n{res.stderr}"
        assert "CROSS_SERVICE_E2E_OK" in res.stdout
    finally:
        compiler_proc.terminate()
        try:
            compiler_proc.wait(timeout=5.0)
        except subprocess.TimeoutExpired:
            compiler_proc.kill()
            compiler_proc.wait(timeout=3.0)
