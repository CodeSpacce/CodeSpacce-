from concurrent.futures import ThreadPoolExecutor
import io
import subprocess
import threading

import pytest

import app.services.executor as executor


def test_cli_exits_naturally_after_docker_kill_no_escalation(monkeypatch):
    calls = []
    killpg_calls = []

    class GracefulPopen:
        pid = 888001

        def __init__(self):
            self.kill_called = False
            self.wait_timeouts = []

        def wait(self, timeout=None):
            self.wait_timeouts.append(timeout)
            return 137

        def kill(self):
            self.kill_called = True

    proc = GracefulPopen()

    def fake_run(cmd, **_kwargs):
        calls.append(cmd)
        if cmd[:2] == ["docker", "inspect"]:
            return subprocess.CompletedProcess(cmd, returncode=1, stdout="", stderr="No such object")
        return subprocess.CompletedProcess(cmd, returncode=0, stdout="", stderr="")

    monkeypatch.setattr(executor.subprocess, "run", fake_run)
    monkeypatch.setattr(executor.os, "killpg", lambda pid, sig: killpg_calls.append((pid, sig)))

    executor._kill_process_and_container(proc, "compiler-graceful-1")

    assert calls[0] == ["docker", "kill", "compiler-graceful-1"]
    assert calls[1] == ["docker", "inspect", "-f", "{{.State.Status}}", "compiler-graceful-1"]
    assert len(proc.wait_timeouts) == 1
    assert proc.wait_timeouts[0] <= executor._CLI_GRACEFUL_EXIT_SECONDS
    assert proc.kill_called is False
    assert killpg_calls == []


def test_cli_remains_alive_and_requires_escalation(monkeypatch):
    killpg_calls = []

    class StubbornPopen:
        pid = 888002

        def __init__(self):
            self.kill_called = False
            self.wait_calls = 0

        def wait(self, timeout=None):
            self.wait_calls += 1
            if self.wait_calls == 1:
                raise subprocess.TimeoutExpired(["docker"], timeout)
            return -9

        def kill(self):
            self.kill_called = True

    proc = StubbornPopen()

    def fake_run(cmd, **_kwargs):
        if cmd[:2] == ["docker", "inspect"]:
            return subprocess.CompletedProcess(cmd, returncode=1, stdout="", stderr="")
        return subprocess.CompletedProcess(cmd, returncode=0, stdout="", stderr="")

    monkeypatch.setattr(executor.subprocess, "run", fake_run)
    monkeypatch.setattr(executor.os, "killpg", lambda pid, sig: killpg_calls.append((pid, sig)))

    executor._kill_process_and_container(proc, "compiler-stubborn-2")

    assert proc.wait_calls == 2
    assert len(killpg_calls) == 1
    assert killpg_calls[0][0] == 888002


def test_container_already_removed_skips_docker_rm(monkeypatch):
    calls = []

    def fake_run(cmd, **_kwargs):
        calls.append(cmd)
        return subprocess.CompletedProcess(cmd, returncode=1, stdout="", stderr="No such object")

    monkeypatch.setattr(executor.subprocess, "run", fake_run)

    removed = executor._ensure_container_removed(
        "compiler-gone-3",
        deadline=executor.time.monotonic() + 2.0,
    )
    assert removed is True
    assert len(calls) == 1
    assert calls[0][:2] == ["docker", "inspect"]


def test_container_removal_delayed_polls_and_forces_rm_for_exited(monkeypatch):
    # Delayed --rm ("removing" twice -> gone)
    inspect_results = iter([
        subprocess.CompletedProcess([], returncode=0, stdout="removing\n", stderr=""),
        subprocess.CompletedProcess([], returncode=0, stdout="removing\n", stderr=""),
        subprocess.CompletedProcess([], returncode=1, stdout="", stderr="No such object"),
    ])
    calls = []

    def fake_removing(cmd, **_kwargs):
        calls.append(cmd)
        return next(inspect_results)

    monkeypatch.setattr(executor.subprocess, "run", fake_removing)
    monkeypatch.setattr(executor.time, "sleep", lambda _s: None)

    assert executor._ensure_container_removed(
        "compiler-delayed-4",
        deadline=executor.time.monotonic() + 2.0,
    ) is True
    assert len(calls) == 3
    assert all(c[:2] == ["docker", "inspect"] for c in calls)

    # Lingering "exited" container triggers exact docker rm -f
    calls2 = []
    responses2 = iter([
        subprocess.CompletedProcess([], returncode=0, stdout="exited\n", stderr=""),
        subprocess.CompletedProcess([], returncode=0, stdout="", stderr=""),
        subprocess.CompletedProcess([], returncode=1, stdout="", stderr="No such object"),
    ])

    def fake_exited(cmd, **_kwargs):
        calls2.append(cmd)
        return next(responses2)

    monkeypatch.setattr(executor.subprocess, "run", fake_exited)
    assert executor._ensure_container_removed(
        "compiler-exited-4",
        deadline=executor.time.monotonic() + 2.0,
    ) is True
    assert calls2[1] == ["docker", "rm", "-f", "compiler-exited-4"]


def test_docker_cleanup_command_failure_preserves_timeout(monkeypatch):
    class TimeoutPopen:
        pid = 888005

        def __init__(self, cmd, **_kwargs):
            self.command = cmd
            self.stdin = io.BytesIO()
            self.stdout = io.BytesIO(b"")
            self.stderr = io.BytesIO(b"")

        def wait(self, timeout=None):
            raise subprocess.TimeoutExpired(self.command, timeout)

        def kill(self):
            pass

    def failing_docker_cmd(cmd, **_kwargs):
        raise OSError("Docker daemon unreachable during cleanup")

    monkeypatch.setattr(executor.subprocess, "Popen", TimeoutPopen)
    monkeypatch.setattr(executor.subprocess, "run", failing_docker_cmd)
    monkeypatch.setattr(executor.os, "killpg", lambda *_args: None)

    resp = executor.execute_python("while True: pass")
    assert resp["status"] == "time_limit_exceeded"
    assert resp["stderr"] == "Execution time limit exceeded"
    assert resp["time"] == 5.0


def test_cleanup_deadline_expiration_stops_polling(monkeypatch):
    ticks = iter([100.0, 100.1, 100.2, 104.0])
    monkeypatch.setattr(executor.time, "monotonic", lambda: next(ticks))
    monkeypatch.setattr(executor.time, "sleep", lambda _s: None)
    monkeypatch.setattr(
        executor.subprocess,
        "run",
        lambda cmd, **_kwargs: subprocess.CompletedProcess(cmd, 0, "removing\n", ""),
    )

    removed = executor._ensure_container_removed("compiler-stuck-6", deadline=103.0)
    assert removed is False


def test_process_exits_before_escalation_handles_process_lookup_error(monkeypatch):
    class RacePopen:
        pid = 888007
        wait_calls = 0

        def wait(self, timeout=None):
            self.wait_calls += 1
            if self.wait_calls == 1:
                raise subprocess.TimeoutExpired(["docker"], timeout)
            return 0

        def kill(self):
            raise ProcessLookupError("already dead")

    proc = RacePopen()

    def raise_plookup(_pid, _sig):
        raise ProcessLookupError("no such process group")

    monkeypatch.setattr(executor.os, "killpg", raise_plookup)
    monkeypatch.setattr(
        executor.subprocess,
        "run",
        lambda cmd, **_kwargs: subprocess.CompletedProcess(cmd, 1, "", "No such object"),
    )

    executor._kill_process_and_container(proc, "compiler-race-7")
    assert proc.wait_calls == 2


def test_reader_writer_threads_terminate_cleanly_after_timeout_cleanup(monkeypatch):
    baseline = threading.active_count()

    class SlowKillPopen:
        pid = 888008

        def __init__(self, cmd, **_kwargs):
            self.command = cmd
            self.stdin = io.BytesIO()
            self.stdout = io.BytesIO(b"partial\n")
            self.stderr = io.BytesIO(b"")

        def wait(self, timeout=None):
            raise subprocess.TimeoutExpired(self.command, timeout)

        def kill(self):
            pass

    monkeypatch.setattr(executor.subprocess, "Popen", SlowKillPopen)
    monkeypatch.setattr(
        executor.subprocess,
        "run",
        lambda cmd, **_kwargs: subprocess.CompletedProcess(cmd, 1, "", "No such object"),
    )
    monkeypatch.setattr(executor.os, "killpg", lambda *_a: None)

    resp = executor.execute_python("while True: pass", stdin="data\n")
    assert resp["status"] == "time_limit_exceeded"
    assert threading.active_count() <= baseline


def test_semaphore_released_exactly_once_on_cleanup_failure(monkeypatch):
    release_calls = 0
    orig_sem = executor._execution_semaphore

    class CountingSemaphore:
        def acquire(self, timeout=None):
            return orig_sem.acquire(timeout=timeout)

        def release(self):
            nonlocal release_calls
            release_calls += 1
            orig_sem.release()

    monkeypatch.setattr(executor, "_execution_semaphore", CountingSemaphore())
    monkeypatch.setattr(executor.os, "killpg", lambda *_a: None)

    class TimeoutPopen:
        pid = 888009

        def __init__(self, cmd, **_kwargs):
            self.command = cmd
            self.stdin = io.BytesIO()
            self.stdout = io.BytesIO(b"")
            self.stderr = io.BytesIO(b"")

        def wait(self, timeout=None):
            raise subprocess.TimeoutExpired(self.command, timeout)

        def kill(self):
            pass

    monkeypatch.setattr(executor.subprocess, "Popen", TimeoutPopen)
    monkeypatch.setattr(
        executor.subprocess,
        "run",
        lambda *_a, **_kw: (_ for _ in ()).throw(RuntimeError("cleanup crash")),
    )

    resp = executor.execute_python("while True: pass")
    assert resp["status"] == "time_limit_exceeded"
    assert release_calls == 1


def test_concurrent_executions_clean_only_exact_owned_containers(monkeypatch):
    cleanup_targets = []
    uuids = iter(["id-a", "id-b", "id-c", "id-d"])
    lock = threading.Lock()

    monkeypatch.setattr(executor.uuid, "uuid4", lambda: next(uuids))
    monkeypatch.setattr(executor.os, "killpg", lambda *_a: None)

    class NamedTimeoutPopen:
        pid = 888010

        def __init__(self, cmd, **_kwargs):
            self.command = cmd
            self.stdin = io.BytesIO()
            self.stdout = io.BytesIO(b"")
            self.stderr = io.BytesIO(b"")

        def wait(self, timeout=None):
            raise subprocess.TimeoutExpired(self.command, timeout)

        def kill(self):
            pass

    def fake_run(cmd, **_kwargs):
        if cmd[:2] in (["docker", "kill"], ["docker", "inspect"], ["docker", "rm"]):
            with lock:
                cleanup_targets.append((cmd[:2], cmd[-1]))
            if cmd[:2] == ["docker", "inspect"]:
                return subprocess.CompletedProcess(cmd, 1, "", "No such object")
        return subprocess.CompletedProcess(cmd, 0, "", "")

    monkeypatch.setattr(executor.subprocess, "Popen", NamedTimeoutPopen)
    monkeypatch.setattr(executor.subprocess, "run", fake_run)

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda _: executor.execute_python("while True: pass"), range(4)))

    assert all(r["status"] == "time_limit_exceeded" for r in results)
    targeted_names = {name for _, name in cleanup_targets}
    assert targeted_names == {
        "compiler-id-a",
        "compiler-id-b",
        "compiler-id-c",
        "compiler-id-d",
    }


@pytest.mark.parametrize(
    "inspect_proc,expected_removed",
    [
        (subprocess.CompletedProcess([], 1, "", "Error response from daemon: No such object: x"), True),
        (subprocess.CompletedProcess([], 1, "", "error: no such container: x"), True),
        (subprocess.CompletedProcess([], 125, "", "Cannot connect to the Docker daemon"), False),
        (subprocess.CompletedProcess([], 1, "", "permission denied while trying to connect to the Docker daemon socket"), False),
        (subprocess.CompletedProcess([], 0, "", ""), False),
        (subprocess.CompletedProcess([], 0, "not-a-valid-status\n", ""), False),
        (subprocess.CompletedProcess([], 1, "", "unexpected failure without known reason"), False),
    ],
)
def test_ensure_container_removed_strict_classification(
    inspect_proc, expected_removed, monkeypatch, caplog
):
    monkeypatch.setattr(executor.subprocess, "run", lambda *_a, **_kw: inspect_proc)
    caplog.set_level("WARNING")
    removed = executor._ensure_container_removed(
        "compiler-strict-test",
        deadline=executor.time.monotonic() + 2.0,
    )
    assert removed is expected_removed
    if not expected_removed:
        assert any("cleanup" in rec.message.lower() for rec in caplog.records)
        # Sanitized operational warnings must never leak raw host paths or stderr tokens
        assert not any("compiler-strict-test" in rec.message for rec in caplog.records)


def test_ensure_container_removed_timeout_and_missing_cli_return_false(monkeypatch):
    def raise_timeout(cmd, **_kwargs):
        raise subprocess.TimeoutExpired(cmd, 1.0)

    monkeypatch.setattr(executor.subprocess, "run", raise_timeout)
    assert executor._ensure_container_removed(
        "compiler-timeout-inspect",
        deadline=executor.time.monotonic() + 2.0,
    ) is False

    def raise_missing(*_args, **_kwargs):
        raise FileNotFoundError("docker not found")

    monkeypatch.setattr(executor.subprocess, "run", raise_missing)
    assert executor._ensure_container_removed(
        "compiler-missing-cli",
        deadline=executor.time.monotonic() + 2.0,
    ) is False


def test_ensure_container_removed_persistent_container_after_rm_returns_false(monkeypatch):
    calls = []
    responses = iter([
        subprocess.CompletedProcess([], 0, "exited\n", ""),
        subprocess.CompletedProcess([], 0, "", ""),
        subprocess.CompletedProcess([], 0, "exited\n", ""),
    ])

    def fake_run(cmd, **_kwargs):
        calls.append(cmd)
        return next(responses)

    monkeypatch.setattr(executor.subprocess, "run", fake_run)
    assert executor._ensure_container_removed(
        "compiler-persistent",
        deadline=executor.time.monotonic() + 2.0,
    ) is False
    assert calls[1] == ["docker", "rm", "-f", "compiler-persistent"]
