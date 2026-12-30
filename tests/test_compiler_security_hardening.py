"""Unit tests for A5.3 compiler sandbox flags, non-root user resolution, and queue bounds."""

from __future__ import annotations

import os
import threading

import pytest

from app.services.executor import _build_docker_command, _resolve_sandbox_user
from app.services.job_queue import ExecutionJobQueue, QueueFullError


def test_resolve_sandbox_user_never_returns_root_even_with_bad_env(monkeypatch) -> None:
    if not (hasattr(os, "getuid") and hasattr(os, "getgid")):
        monkeypatch.setattr(os, "getuid", lambda: 0, raising=False)
        monkeypatch.setattr(os, "getgid", lambda: 0, raising=False)
    else:
        monkeypatch.setattr(os, "getuid", lambda: 0)
        monkeypatch.setattr(os, "getgid", lambda: 0)

    monkeypatch.setenv("COMPILER_SANDBOX_UID", "0")
    monkeypatch.setenv("COMPILER_SANDBOX_GID", "0")
    assert _resolve_sandbox_user() == "65534:65534"

    monkeypatch.setenv("COMPILER_SANDBOX_UID", "not-an-int")
    monkeypatch.setenv("COMPILER_SANDBOX_GID", "-5")
    assert _resolve_sandbox_user() == "65534:65534"

    monkeypatch.setenv("COMPILER_SANDBOX_UID", "10001")
    monkeypatch.setenv("COMPILER_SANDBOX_GID", "10001")
    assert _resolve_sandbox_user() == "10001:10001"


def test_build_docker_command_enforces_hard_isolation_flags() -> None:
    cmd = _build_docker_command(
        "compiler-test-12345678",
        "256m",
        "/tmp/compiler_abc",
        "python:3.13-slim",
        ["python", "main.py"],
        readonly_workspace=True,
    )
    joined = " ".join(cmd)
    assert "--network none" in joined
    assert "--cap-drop ALL" in joined
    assert "--security-opt no-new-privileges" in joined
    assert "--read-only" in joined
    assert "--pids-limit 64" in joined
    assert "--memory 256m" in joined
    assert "--memory-swap 256m" in joined
    assert "--cpus 1" in joined
    assert "--pull never" in joined
    assert "--log-driver none" in joined
    assert "type=bind,src=/tmp/compiler_abc,dst=/workspace,readonly" in joined


def test_execution_job_queue_enforces_depth_limit(monkeypatch) -> None:
    monkeypatch.setenv("COMPILER_MAX_QUEUE_DEPTH", "1")
    queue = ExecutionJobQueue(max_workers=1)
    gate = threading.Event()
    started = threading.Event()

    def _blocking_job():
        started.set()
        gate.wait(timeout=2.0)
        return {"status": "accepted"}

    try:
        queue.submit_async(_blocking_job, language="python", mode="single_file")
        assert started.wait(timeout=1.0)
        with pytest.raises(QueueFullError):
            queue.submit_async(_blocking_job, language="python", mode="single_file")
    finally:
        gate.set()
        queue.drain(timeout_seconds=2.0)
