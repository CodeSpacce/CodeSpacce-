from concurrent.futures import ThreadPoolExecutor
import io
import subprocess
import threading

import pytest

import app.services.executor as executor


def _patch_killpg(monkeypatch, fn):
    if hasattr(executor.os, "killpg"):
        monkeypatch.setattr(executor.os, "killpg", fn)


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
    _patch_killpg(monkeypatch, lambda pid, sig: killpg_calls.append((pid, sig)))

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
    _patch_killpg(monkeypatch, lambda pid, sig: killpg_calls.append((pid, sig)))

    executor._kill_process_and_container(proc, "compiler-stubborn-2")

    assert proc.wait_calls == 2
    if hasattr(executor.os, "killpg"):
        assert len(killpg_calls) == 1
        assert killpg_calls[0][0] == 888002
    else:
        assert proc.kill_called is True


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
    created_workspaces = []
    orig_mkdtemp = executor.tempfile.mkdtemp

    def track_mkdtemp(*args, **kwargs):
        path = orig_mkdtemp(*args, **kwargs)
        created_workspaces.append(path)
        return path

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

    monkeypatch.setattr(executor.tempfile, "mkdtemp", track_mkdtemp)
    monkeypatch.setattr(executor.subprocess, "Popen", TimeoutPopen)
    monkeypatch.setattr(executor.subprocess, "run", failing_docker_cmd)
    _patch_killpg(monkeypatch, lambda *_args: None)

    try:
        resp = executor.execute_python("while True: pass")
        assert resp["status"] == "time_limit_exceeded"
        assert resp["stderr"] == "Execution time limit exceeded"
        assert resp["time"] == 5.0
        # Deferred cleanup leaves workspace intact when container removal is unconfirmed
        compiler_dirs = [
            ws_path for ws_path in created_workspaces
            if __import__("os").path.basename(ws_path).startswith("compiler_")
        ]
        assert len(compiler_dirs) == 1
        assert __import__("os").path.exists(compiler_dirs[0])
    finally:
        for ws_path in created_workspaces:
            if __import__("os").path.exists(ws_path):
                __import__("shutil").rmtree(ws_path, ignore_errors=True)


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

    _patch_killpg(monkeypatch, raise_plookup)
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
    _patch_killpg(monkeypatch, lambda *_a: None)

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
    _patch_killpg(monkeypatch, lambda *_a: None)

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

    created_workspaces = []
    orig_mkdtemp = executor.tempfile.mkdtemp

    def track_mkdtemp(*args, **kwargs):
        path = orig_mkdtemp(*args, **kwargs)
        created_workspaces.append(path)
        return path

    monkeypatch.setattr(executor.tempfile, "mkdtemp", track_mkdtemp)
    monkeypatch.setattr(executor.subprocess, "Popen", TimeoutPopen)
    monkeypatch.setattr(
        executor.subprocess,
        "run",
        lambda *_a, **_kw: (_ for _ in ()).throw(RuntimeError("cleanup crash")),
    )

    try:
        resp = executor.execute_python("while True: pass")
        assert resp["status"] == "time_limit_exceeded"
        assert release_calls == 1
    finally:
        for ws_path in created_workspaces:
            if __import__("os").path.exists(ws_path):
                __import__("shutil").rmtree(ws_path, ignore_errors=True)


def test_concurrent_executions_clean_only_exact_owned_containers(monkeypatch):
    cleanup_targets = []
    uuids = iter(["id-a", "id-b", "id-c", "id-d"])
    lock = threading.Lock()

    monkeypatch.setattr(executor.uuid, "uuid4", lambda: next(uuids))
    _patch_killpg(monkeypatch, lambda *_a: None)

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


@pytest.mark.parametrize("mode", [0o000, 0o400, 0o500, 0o700])
def test_managed_workspace_cleans_restrictive_permissions(mode):
    import os
    ws_path = None
    with executor._managed_workspace() as ws:
        ws_path = ws.path
        nested = os.path.join(ws_path, "locked", "deep")
        os.makedirs(nested, mode=0o700)
        ro_file = os.path.join(nested, "data.txt")
        with open(ro_file, "w", encoding="utf-8") as f:
            f.write("secret")
        os.chmod(ro_file, 0o444)
        os.chmod(nested, mode)
        os.chmod(os.path.join(ws_path, "locked"), mode)

    assert not os.path.exists(ws_path)


def test_managed_workspace_symlink_leaves_external_sentinel_untouched(tmp_path):
    import os
    sentinel_dir = tmp_path / "external_sentinel"
    sentinel_dir.mkdir(mode=0o755)
    sentinel_file = sentinel_dir / "keep.txt"
    sentinel_file.write_text("DO_NOT_TOUCH", encoding="utf-8")
    os.chmod(sentinel_file, 0o444)

    ws_path = None
    with executor._managed_workspace() as ws:
        ws_path = ws.path
        locked = os.path.join(ws_path, "locked")
        os.mkdir(locked, 0o700)
        try:
            os.symlink(str(sentinel_file), os.path.join(locked, "file_link"))
            os.symlink(str(sentinel_dir), os.path.join(locked, "dir_link"))
        except OSError:
            if os.name == "nt":
                pytest.skip("Symlink creation requires elevated privilege on Windows")
            raise
        os.chmod(locked, 0o500)

    assert not os.path.exists(ws_path)
    assert sentinel_file.read_text(encoding="utf-8") == "DO_NOT_TOUCH"
    assert (os.stat(sentinel_file).st_mode & 0o777) == 0o444
    os.chmod(sentinel_file, 0o600)


def test_managed_workspace_handles_already_absent_and_unconfirmed_container(monkeypatch, caplog):
    import gc
    import os
    import shutil
    caplog.set_level("WARNING")

    with executor._managed_workspace() as ws:
        ws_path = ws.path
        shutil.rmtree(ws_path)
        assert not os.path.exists(ws_path)
    assert not os.path.exists(ws_path)

    # Unconfirmed container removal defers workspace deletion completely (no chmod, no rmtree, no finalizer)
    rmtree_calls = []
    chmod_calls = []
    orig_rmtree = executor.shutil.rmtree
    orig_chmod = executor.os.chmod

    def spy_rmtree(path, *args, **kwargs):
        rmtree_calls.append(path)
        return orig_rmtree(path, *args, **kwargs)

    def spy_chmod(path, mode, *args, **kwargs):
        chmod_calls.append((path, mode))
        return orig_chmod(path, mode, *args, **kwargs)

    monkeypatch.setattr(executor.shutil, "rmtree", spy_rmtree)
    monkeypatch.setattr(executor.os, "chmod", spy_chmod)

    ws2_path = None
    try:
        with executor._managed_workspace() as ws2:
            ws2_path = ws2.path
            sentinel = os.path.join(ws2_path, "kept.py")
            with open(sentinel, "w", encoding="utf-8") as f:
                f.write("print('deferred')\n")
            ws2.container_unconfirmed = True

        gc.collect()
        assert os.path.exists(ws2_path)
        assert os.path.exists(os.path.join(ws2_path, "kept.py"))
        assert rmtree_calls == []
        assert chmod_calls == []

        deferred_logs = [
            r.message for r in caplog.records
            if "container removal was not confirmed" in r.message.lower()
        ]
        assert deferred_logs
        assert "deferring" in deferred_logs[-1].lower()
        assert os.path.basename(ws2_path) in deferred_logs[-1]
        assert ws2_path not in deferred_logs[-1]
    finally:
        if ws2_path and os.path.exists(ws2_path):
            orig_rmtree(ws2_path, ignore_errors=True)


def test_executor_preserves_result_and_semaphore_on_workspace_cleanup_oserror(monkeypatch, caplog):
    import os
    import shutil
    caplog.set_level("WARNING")
    created_paths = []
    orig_mkdtemp = executor.tempfile.mkdtemp

    def track_mkdtemp(*args, **kwargs):
        path = orig_mkdtemp(*args, **kwargs)
        created_paths.append(path)
        return path

    def failing_remove(path):
        raise OSError(f"cleanup boom at {path}")

    monkeypatch.setattr(executor.tempfile, "mkdtemp", track_mkdtemp)
    monkeypatch.setattr(executor, "_remove_workspace_tree", failing_remove)

    class OkPopen:
        pid = 888111

        def __init__(self, cmd, **_kwargs):
            self.stdin = io.BytesIO()
            self.stdout = io.BytesIO(b"hello\n")
            self.stderr = io.BytesIO(b"")

        def wait(self, timeout=None):
            return 0

        def kill(self):
            pass

    monkeypatch.setattr(executor.subprocess, "Popen", OkPopen)
    try:
        res = executor.execute_python("print('hello')")
        assert res["status"] == "accepted"
        assert res["stdout"] == "hello\n"
        assert any("workspace cleanup failed" in r.message.lower() for r in caplog.records)
        assert not any(p in r.message for p in created_paths for r in caplog.records)
    finally:
        for p in created_paths:
            if p and os.path.exists(p):
                shutil.rmtree(p, ignore_errors=True)

    acquired = [
        executor._execution_semaphore.acquire(blocking=False)
        for _ in range(executor.MAX_CONCURRENT_EXECUTIONS)
    ]
    try:
        assert all(acquired)
    finally:
        for ok in acquired:
            if ok:
                executor._execution_semaphore.release()
