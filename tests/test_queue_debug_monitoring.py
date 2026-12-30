"""Tests for async job queue, batch execution, sandboxed debugger MVP, health, and telemetry."""

import json
import time

from fastapi.testclient import TestClient
import pytest

from app.main import app
from app.services.job_queue import JOB_QUEUE, QueueFullError
from app.services.telemetry import TELEMETRY

client = TestClient(app)


def test_async_execution_and_status_polling_unit(monkeypatch):
    monkeypatch.setattr(
        "app.routes.execution.execute_python",
        lambda src, stdin: {
            "status": "accepted",
            "stdout": f"async:{stdin}",
            "stderr": "",
            "compile_output": "",
            "time": 0.05,
            "memory": None,
        },
    )
    submit = client.post(
        "/execute/async",
        json={"language": "python", "source_code": "print(input())", "stdin": "hello"},
    )
    assert submit.status_code == 202
    job_id = submit.json()["job_id"]
    assert submit.json()["status"] in ("queued", "running", "completed")

    final_body = None
    for _ in range(40):
        poll = client.get(f"/executions/{job_id}")
        assert poll.status_code == 200
        final_body = poll.json()
        if final_body["status"] == "completed":
            break
        time.sleep(0.02)

    assert final_body is not None
    assert final_body["status"] == "completed"
    assert final_body["result"]["stdout"] == "async:hello"

    missing = client.get("/executions/nonexistent-job-id")
    assert missing.status_code == 404


def test_queue_full_returns_503(monkeypatch):
    monkeypatch.setattr(
        JOB_QUEUE,
        "submit_async",
        lambda *_a, **_kw: (_ for _ in ()).throw(QueueFullError("Execution queue is full.")),
    )
    resp = client.post(
        "/execute/async",
        json={"language": "python", "source_code": "print(1)"},
    )
    assert resp.status_code == 503


def test_batch_execution_and_fail_fast_unit(monkeypatch):
    def fake_py(src, _stdin):
        if "FAIL" in src:
            return {"status": "runtime_error", "stdout": "", "stderr": "boom", "compile_output": "", "time": 0.01, "memory": None}
        return {"status": "accepted", "stdout": src, "stderr": "", "compile_output": "", "time": 0.01, "memory": None}

    monkeypatch.setattr("app.routes.execution.execute_python", fake_py)

    batch_ok = client.post(
        "/execute/batch",
        json={
            "items": [
                {"language": "python", "source_code": "ok1"},
                {"language": "python", "source_code": "FAIL"},
                {"language": "python", "source_code": "ok2"},
            ],
            "fail_fast": True,
        },
    )
    assert batch_ok.status_code == 200
    body = batch_ok.json()
    assert body["total"] == 3
    assert body["succeeded"] == 1
    assert body["failed"] == 1
    assert body["skipped"] == 1
    assert body["results"][2]["status"] == "skipped"


def test_metrics_telemetry_and_worker_health_sanitization(caplog):
    TELEMETRY.reset_for_tests()
    caplog.set_level("INFO")

    secret_source = "SECRET_USER_SOURCE_12345"
    secret_stdin = "SECRET_USER_STDIN_67890"
    TELEMETRY.record_execution(
        exec_id="exec-t1",
        language="python",
        mode="single_file",
        status="internal_error",
        duration_seconds=None,
        memory_kb=None,
        error_summary="/tmp/compiler_abc/secret_path leaked",
    )
    assert secret_source not in caplog.text
    assert secret_stdin not in caplog.text

    m_json = client.get("/metrics")
    assert m_json.status_code == 200
    snap = m_json.json()
    assert snap["total_executions"] == 1
    assert snap["by_status"]["internal_error"] == 1
    assert snap["recent_failures"][0]["summary"] == "Execution infrastructure error"

    m_prom = client.get("/metrics?format=prometheus")
    assert m_prom.status_code == 200
    assert "compiler_executions_total 1" in m_prom.text

    q_resp = client.get("/queue/status")
    assert q_resp.status_code == 200
    assert q_resp.json()["max_workers"] == 4

    w_resp = client.get("/health/workers")
    assert w_resp.status_code == 200
    assert w_resp.json()["status"] in ("healthy", "degraded")


def test_debug_rejects_unsupported_languages():
    resp = client.post(
        "/debug",
        json={"language": "c", "source_code": "int main(){return 0;}", "breakpoints": [1]},
    )
    assert resp.status_code == 400


@pytest.mark.docker
def test_sandbox_python_debugger_real_docker():
    code = (
        "a = int(input())\n"
        "b = a + 5\n"
        "print('RES', b)\n"
    )
    resp = client.post(
        "/debug",
        json={"language": "python", "source_code": code, "breakpoints": [2, 3], "stdin": "7\n"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "accepted"
    assert body["stdout"].strip() == "RES 12"
    assert [e["line"] for e in body["events"]] == [2, 3]
    assert body["events"][0]["locals"]["a"] == "7"
    assert body["events"][1]["locals"]["b"] == "12"
    assert isinstance(body["memory"], int) and body["memory"] > 0


@pytest.mark.docker
def test_async_and_batch_execution_real_docker():
    async_resp = client.post(
        "/execute/async",
        json={"language": "ruby", "source_code": 'puts "hi-async"'},
    )
    assert async_resp.status_code == 202
    job_id = async_resp.json()["job_id"]

    status_body = None
    for _ in range(50):
        poll = client.get(f"/executions/{job_id}")
        status_body = poll.json()
        if status_body["status"] == "completed":
            break
        time.sleep(0.05)

    assert status_body is not None and status_body["status"] == "completed"
    assert status_body["result"]["stdout"].strip() == "hi-async"

    batch_resp = client.post(
        "/execute/batch",
        json={
            "items": [
                {"language": "python", "source_code": "print('py')"},
                {"language": "javascript", "source_code": "console.log('js')"},
                {"language": "php", "source_code": '<?php echo "php\\n";'},
            ]
        },
    )
    assert batch_resp.status_code == 200
    b = batch_resp.json()
    assert b["total"] == 3
    assert b["succeeded"] == 3
    assert [r["result"]["stdout"].strip() for r in b["results"]] == ["py", "js", "php"]


def test_debugger_preserves_events_on_large_stderr_and_strips_unclosed_marker(tmp_path):
    import os as _os
    import subprocess as _subprocess
    import sys as _sys
    import app.services.debugger as debugger
    from app.services.executor import MAX_OUTPUT_BYTES

    # 1. Partial/unclosed marker must never leak internal JSON into cleaned stderr
    marker = "__TEST_UNCLOSED_MARKER__"
    cleaned, events = debugger._extract_debug_events(
        f"user line\n{marker}[{{\"step\": 1",
        marker,
    )
    assert marker not in cleaned
    assert cleaned == "user line"
    assert events == []

    # 2. >1 MiB user sys.stderr must not truncate away trailing trace envelope
    target = tmp_path / "noisy.py"
    target.write_text(
        "import sys\n"
        "x = 42\n"
        "sys.stderr.write('E' * 1_200_000)\n",
        encoding="utf-8",
    )
    run_marker = "__TEST_LARGE_STDERR_MARKER__"
    harness_script = tmp_path / "harness_large.py"
    harness_script.write_text(
        debugger._PYTHON_DEBUG_DRIVER.replace(
            'TARGET = "/workspace/main.py"',
            f"TARGET = {str(target)!r}",
            1,
        ),
        encoding="utf-8",
    )
    proc = _subprocess.run(
        [_sys.executable, str(harness_script)],
        capture_output=True,
        env={
            **_os.environ,
            "CS_DBG_MARKER": run_marker,
            "CS_DBG_BPS": "[]",
            "CS_DBG_MAX": "20",
        },
        timeout=10,
    )
    assert proc.returncode == 0
    bounded_stderr = proc.stderr[:MAX_OUTPUT_BYTES].decode("utf-8", errors="replace")
    user_stderr, extracted = debugger._extract_debug_events(bounded_stderr, run_marker)
    assert run_marker not in user_stderr
    assert len(extracted) >= 2
