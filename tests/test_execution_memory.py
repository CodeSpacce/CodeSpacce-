"""Unit tests verifying execution memory schema contract and honest unavailable handling."""

import io
import subprocess

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.main import app
from app.schemas.execution import ExecutionResponse
import app.services.executor as executor


client = TestClient(app)


def _fake_popen(*, returncode=0, stdout=b"", stderr=b"", timeout_on_wait=False):
    class FakePopen:
        def __init__(self, command, **_kwargs):
            self.pid = 654321
            self.command = command
            self.stdin = io.BytesIO()
            self.stdout = io.BytesIO(stdout)
            self.stderr = io.BytesIO(stderr)
            self.returncode = returncode

        def wait(self, timeout=None):
            if timeout_on_wait:
                raise subprocess.TimeoutExpired(self.command, timeout or 1)
            return self.returncode

        def kill(self):
            pass

    return FakePopen


def test_execution_response_schema_valid_zero_missing_and_rejects_negative():
    measured = ExecutionResponse(status="accepted", time=0.12, memory=16384)
    assert measured.memory == 16384

    zero_mem = ExecutionResponse(status="accepted", time=0.01, memory=0)
    assert zero_mem.memory == 0

    missing_mem = ExecutionResponse(status="accepted", time=0.05)
    assert missing_mem.memory is None

    with pytest.raises(ValidationError):
        ExecutionResponse(status="accepted", time=0.05, memory=-1)


def test_executor_returns_null_memory_on_accepted_compile_error_runtime_error_and_timeout(
    monkeypatch,
):
    import threading

    # Accepted interpreted execution (no cgroup file exposed in mock -> None, never fabricated)
    monkeypatch.setattr(executor.subprocess, "Popen", _fake_popen(returncode=0, stdout=b"ok\n"))
    accepted = executor.execute_python("print('ok')")
    assert accepted["status"] == "accepted"
    assert accepted["memory"] is None

    # Compilation error
    monkeypatch.setattr(
        executor.subprocess,
        "Popen",
        _fake_popen(returncode=1, stderr=b"main.c:1:1: error: syntax"),
    )
    compile_err = executor.execute_c("broken")
    assert compile_err["status"] == "compilation_error"
    assert compile_err["memory"] is None

    # Runtime error
    monkeypatch.setattr(
        executor.subprocess,
        "Popen",
        _fake_popen(returncode=139, stderr=b"Segmentation fault"),
    )
    runtime_err = executor.execute_python("raise RuntimeError('boom')")
    assert runtime_err["status"] == "runtime_error"
    assert runtime_err["memory"] is None

    # Timeout
    monkeypatch.setattr(executor.subprocess, "Popen", _fake_popen(timeout_on_wait=True))
    monkeypatch.setattr(
        executor.subprocess,
        "run",
        lambda cmd, **_kw: subprocess.CompletedProcess(cmd, returncode=1, stdout="", stderr="No such object"),
    )
    if hasattr(executor.os, "killpg"):
        monkeypatch.setattr(executor.os, "killpg", lambda _pid, _sig: None)
    timed_out = executor.execute_python("while True: pass")
    assert timed_out["status"] == "time_limit_exceeded"
    assert timed_out["memory"] is None

    # Measured cgroup peak bytes convert cleanly to integer KiB
    def _fake_sampler(_cidfile_path: str):
        stop_event = threading.Event()
        state = {"peak_bytes": 2 * 1024 * 1024}
        thread = threading.Thread(target=lambda: None, daemon=True)
        thread.start()
        return stop_event, state, thread

    monkeypatch.setattr(executor.subprocess, "Popen", _fake_popen(returncode=0, stdout=b"ok\n"))
    monkeypatch.setattr(executor, "start_cgroup_memory_sampler", _fake_sampler)
    measured = executor.execute_python("print('ok')")
    assert measured["status"] == "accepted"
    assert measured["memory"] == 2048


def test_execute_endpoint_rejects_unsupported_language_cleanly():
    resp = client.post(
        "/execute",
        json={"language": "rust", "source_code": "fn main() {}", "stdin": ""},
    )
    assert resp.status_code == 400
    assert "memory" not in resp.json()
