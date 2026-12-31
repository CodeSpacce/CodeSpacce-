import io
import subprocess
import pytest
import app.services.executor as executor


def _make_fake_popen_cls(*, returncode=0, stdout=b"", stderr=b"", wait_side_effect=None):
    class FakePopen:
        def __init__(self, command, **_kwargs):
            self.pid = 999999
            self.command = command
            self.stdin = io.BytesIO()
            self.stdout = io.BytesIO(stdout)
            self.stderr = io.BytesIO(stderr)
            self.returncode = returncode
            self.killed = False

        def wait(self, timeout=None):
            if wait_side_effect is not None:
                return wait_side_effect(self.command, timeout)
            return self.returncode

        def kill(self):
            self.killed = True

    return FakePopen


@pytest.mark.parametrize(
    "returncode,stderr,expected",
    [
        (125, "Cannot connect to the Docker daemon", True),
        (125, "Is the Docker daemon running?", True),
        (125, "Permission denied", False),
        (1, "Cannot connect to the Docker daemon", False),
    ],
)
def test_is_docker_unavailable(returncode, stderr, expected):
    result = subprocess.CompletedProcess(
        args=[],
        returncode=returncode,
        stdout="",
        stderr=stderr,
    )

    assert executor.is_docker_unavailable(result) is expected


@pytest.mark.parametrize(
    "execute",
    [
        executor.execute_python,
        executor.execute_c,
    ],
)
def test_docker_unavailable_result(execute, monkeypatch):
    monkeypatch.setattr(
        executor.subprocess,
        "Popen",
        _make_fake_popen_cls(
            returncode=125,
            stderr=b"Cannot connect to the Docker daemon",
        ),
    )

    response = execute("print('test')" if execute == executor.execute_python else "int main() { return 0; }")

    assert response["status"] == "docker_unavailable"
    assert response["stdout"] == ""
    assert response["compile_output"] == ""
    assert response["time"] is None


@pytest.mark.parametrize(
    "execute,source_code",
    [
        (executor.execute_python, "print('test')"),
        (executor.execute_c, "int main() { return 0; }"),
    ],
)
def test_docker_missing(execute, source_code, monkeypatch):
    def raise_missing(*_args, **_kwargs):
        raise FileNotFoundError("docker not found")

    monkeypatch.setattr(executor.subprocess, "Popen", raise_missing)

    response = execute(source_code)

    assert response["status"] == "docker_unavailable"


@pytest.mark.parametrize("returncode", [125, 126, 127])
def test_compiler_docker_invocation_failure(returncode, monkeypatch):
    monkeypatch.setattr(
        executor.subprocess,
        "Popen",
        _make_fake_popen_cls(returncode=returncode, stderr=b"Permission denied"),
    )

    response = executor.execute_c("int main() { return 0; }")

    assert response["status"] == "internal_error"
    assert response["stderr"] == "Permission denied"
    assert response["compile_output"] == ""


def assert_docker_security_flags(command, memory):
    assert command[command.index("--log-driver") + 1] == "none"
    assert command[command.index("--network") + 1] == "none"
    assert command[command.index("--memory") + 1] == memory
    assert command[command.index("--memory-swap") + 1] == memory
    assert command[command.index("--cpus") + 1] == "1"
    assert command[command.index("--pids-limit") + 1] == "64"
    assert "--read-only" in command
    assert command[command.index("--cap-drop") + 1] == "ALL"
    assert command[command.index("--security-opt") + 1] == "no-new-privileges"


@pytest.mark.parametrize("memory", ["256m", "512m"])
def test_build_docker_command_security(memory):
    command = executor._build_docker_command(
        "compiler-test",
        memory,
        "/tmp/compiler-test",
        "gcc:14",
        ["gcc", "main.c"],
    )

    assert command[command.index("--name") + 1] == "compiler-test"
    assert_docker_security_flags(command, memory)
    assert command[command.index("--mount") + 1] == "type=bind,src=/tmp/compiler-test,dst=/workspace"
    assert command[command.index("--workdir") + 1] == "/workspace"
    assert "gcc:14" in command
    assert command[-2:] == ["gcc", "main.c"]
    if hasattr(executor.os, "getuid") and hasattr(executor.os, "getgid"):
        assert (
            command[command.index("--user") + 1]
            == f"{executor.os.getuid()}:{executor.os.getgid()}"
        )


@pytest.mark.parametrize(
    "execute,source_code,expected_commands",
    [
        (executor.execute_python, "print('test')", 1),
        (executor.execute_c, "int main() { return 0; }", 2),
    ],
)
def test_execution_commands_security_and_unique_names(
    execute, source_code, expected_commands, monkeypatch
):
    commands = []
    ids = iter(["execution-one", "execution-two"])

    monkeypatch.setattr(executor.uuid, "uuid4", lambda: next(ids))

    base_cls = _make_fake_popen_cls(returncode=0)

    class RecordingPopen(base_cls):
        def __init__(self, command, **kwargs):
            commands.append(command)
            super().__init__(command, **kwargs)

    monkeypatch.setattr(executor.subprocess, "Popen", RecordingPopen)

    execute(source_code)
    execute(source_code)

    assert len(commands) == expected_commands * 2

    names = [
        command[command.index("--name") + 1]
        for command in commands
    ]

    assert len(names) == len(set(names))

    for command in commands:
        assert_docker_security_flags(command, "256m")


def test_concurrent_python_executions_have_unique_container_names(monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    barrier = Barrier(4)
    commands = []
    base_cls = _make_fake_popen_cls(returncode=0, stdout=b"ok")

    class BarrierPopen(base_cls):
        def __init__(self, command, **kwargs):
            commands.append(command)
            barrier.wait(timeout=10)
            super().__init__(command, **kwargs)

    monkeypatch.setattr(executor.subprocess, "Popen", BarrierPopen)

    with ThreadPoolExecutor(max_workers=4) as pool:
        responses = list(
            pool.map(
                executor.execute_python,
                ["print('one')", "print('two')", "print('three')", "print('four')"],
            )
        )

    names = [
        command[command.index("--name") + 1]
        for command in commands
    ]

    assert len(commands) == 4
    assert len(set(names)) == 4
    assert all(response["status"] == "accepted" for response in responses)
    assert all(response["stdout"] == "ok" for response in responses)


@pytest.mark.parametrize(
    "execute,source_code",
    [
        (executor.execute_cpp, "int main() { return 0; }"),
        (executor.execute_java, "public class Main { public static void main(String[] args) {} }"),
    ],
)
def test_cpp_and_java_docker_unavailable_and_missing(execute, source_code, monkeypatch):
    monkeypatch.setattr(
        executor.subprocess,
        "Popen",
        _make_fake_popen_cls(returncode=125, stderr=b"Cannot connect to the Docker daemon"),
    )
    assert execute(source_code)["status"] == "docker_unavailable"

    def raise_missing(*_args, **_kwargs):
        raise FileNotFoundError("docker missing")

    monkeypatch.setattr(executor.subprocess, "Popen", raise_missing)
    assert execute(source_code)["status"] == "docker_unavailable"


@pytest.mark.parametrize("returncode", [125, 126, 127])
def test_python_docker_invocation_failure(returncode, monkeypatch):
    monkeypatch.setattr(
        executor.subprocess,
        "Popen",
        _make_fake_popen_cls(returncode=returncode, stderr=b"docker invocation error"),
    )

    response = executor.execute_python("print('hi')")
    assert response["status"] == "internal_error"
    assert response["stderr"] == "docker invocation error"
    assert response["time"] is None


def test_run_stage_docker_125_returns_internal_error(monkeypatch):
    specs = iter([
        (0, b"", b""),
        (125, b"", b"docker daemon error"),
    ])

    class SequencedPopen:
        def __init__(self, command, **_kwargs):
            rc, out, err = next(specs)
            self.pid = 999999
            self.returncode = rc
            self.stdin = io.BytesIO()
            self.stdout = io.BytesIO(out)
            self.stderr = io.BytesIO(err)

        def wait(self, timeout=None):
            return self.returncode

        def kill(self):
            pass

    monkeypatch.setattr(executor.subprocess, "Popen", SequencedPopen)

    response = executor.execute_c("int main() { return 0; }")
    assert response["status"] == "internal_error"
    assert response["stderr"] == "docker daemon error"
    assert response["compile_output"] == ""


@pytest.mark.parametrize(
    "execute,source_code,expected_time",
    [
        (executor.execute_python, "while True: pass", 5.0),
        (executor.execute_c, "int main() { while(1) {} return 0; }", 5.0),
        (executor.execute_java, "public class Main { public static void main(String[] args) { while(true) {} } }", 8.0),
    ],
)
def test_timeout_cleanup_failure_preserves_timeout_response(
    execute, source_code, expected_time, monkeypatch
):
    import os
    import shutil

    created_workspaces = []
    orig_mkdtemp = executor.tempfile.mkdtemp

    def track_mkdtemp(*args, **kwargs):
        path = orig_mkdtemp(*args, **kwargs)
        created_workspaces.append(path)
        return path

    def wait_timeout(command, _timeout):
        raise subprocess.TimeoutExpired(command, expected_time)

    def kill_fails(command, **_kwargs):
        raise subprocess.TimeoutExpired(command, 3)

    monkeypatch.setattr(executor.tempfile, "mkdtemp", track_mkdtemp)
    monkeypatch.setattr(executor.subprocess, "Popen", _make_fake_popen_cls(wait_side_effect=wait_timeout))
    monkeypatch.setattr(executor.subprocess, "run", kill_fails)

    try:
        response = execute(source_code)
        assert response["status"] == "time_limit_exceeded"
        assert response["stderr"] == "Execution time limit exceeded"
        assert response["time"] == expected_time
    finally:
        for ws_path in created_workspaces:
            if os.path.exists(ws_path):
                shutil.rmtree(ws_path, ignore_errors=True)


def test_compile_stage_timeout_kills_compile_container(monkeypatch):
    killed = []
    monkeypatch.setattr(executor.uuid, "uuid4", lambda: "fixed-id")

    def wait_timeout(command, _timeout):
        raise subprocess.TimeoutExpired(command, 5)

    def fake_kill_run(command, **_kwargs):
        if command[:2] == ["docker", "kill"]:
            killed.append(command[2])
            return subprocess.CompletedProcess(args=command, returncode=0, stdout="", stderr="")
        if command[:2] == ["docker", "inspect"]:
            return subprocess.CompletedProcess(args=command, returncode=1, stdout="", stderr="No such object")
        return subprocess.CompletedProcess(args=command, returncode=0, stdout="", stderr="")

    monkeypatch.setattr(executor.subprocess, "Popen", _make_fake_popen_cls(wait_side_effect=wait_timeout))
    monkeypatch.setattr(executor.subprocess, "run", fake_kill_run)

    response = executor.execute_cpp("int main() { return 0; }")
    assert response["status"] == "time_limit_exceeded"
    assert response["time"] == 5.0
    assert killed == ["compiler-fixed-id-compile"]


def test_shared_deadline_passes_remaining_time_to_run_stage(monkeypatch):
    timeouts = []
    tick = iter([100.0, 100.1, 103.5, 104.0])
    monkeypatch.setattr(executor.time, "perf_counter", lambda: next(tick))

    def fake_bounded(command, *, input_text="", timeout_seconds=5.0, container_name=None, **_kwargs):
        timeouts.append(timeout_seconds)
        return executor._BoundedProcessResult(returncode=0, stdout="ok", stderr="")

    monkeypatch.setattr(executor, "_run_bounded_docker", fake_bounded)

    response = executor.execute_c("int main() { return 0; }")
    assert response["status"] == "accepted"
    assert len(timeouts) == 2
    assert timeouts[0] == pytest.approx(4.9, abs=0.05)
    assert timeouts[1] == pytest.approx(1.5, abs=0.05)


def test_expired_deadline_after_compile_skips_run_stage(monkeypatch):
    commands = []
    tick = iter([100.0, 100.1, 105.5])
    monkeypatch.setattr(executor.time, "perf_counter", lambda: next(tick))

    def fake_bounded(command, **_kwargs):
        commands.append(command)
        return executor._BoundedProcessResult(returncode=0, stdout="", stderr="")

    monkeypatch.setattr(executor, "_run_bounded_docker", fake_bounded)

    response = executor.execute_c("int main() { return 0; }")
    assert response["status"] == "time_limit_exceeded"
    assert response["time"] == 5.0
    assert len(commands) == 1


def test_concurrency_queue_busy_returns_internal_error(monkeypatch):
    class BusySemaphore:
        def acquire(self, timeout=None):
            return False

        def release(self):
            pass

    monkeypatch.setattr(executor, "_execution_semaphore", BusySemaphore())

    py_resp = executor.execute_python("print(1)")
    c_resp = executor.execute_c("int main() { return 0; }")

    assert py_resp["status"] == "internal_error"
    assert "busy" in py_resp["stderr"].lower()
    assert c_resp["status"] == "internal_error"
    assert "busy" in c_resp["stderr"].lower()


def test_run_bounded_docker_uses_utf8_replace_on_invalid_bytes(monkeypatch):
    monkeypatch.setattr(
        executor.subprocess,
        "Popen",
        _make_fake_popen_cls(
            returncode=0,
            stdout=b"\xff\xfehello\n",
            stderr=b"warn-\x80\n",
        ),
    )

    py_resp = executor.execute_python("print('hi')")
    assert py_resp["status"] == "accepted"
    assert "hello" in py_resp["stdout"]
    assert "\ufffd" in py_resp["stdout"]
    assert "warn-" in py_resp["stderr"]
    assert "\ufffd" in py_resp["stderr"]


def test_unexpected_exception_does_not_leak_host_details(monkeypatch):
    def boom(*_args, **_kwargs):
        raise RuntimeError("sensitive /tmp/compiler_secret/internal_host_path failure")

    monkeypatch.setattr(executor.subprocess, "Popen", boom)

    py_resp = executor.execute_python("print(1)")
    c_resp = executor.execute_c("int main() { return 0; }")

    for resp in (py_resp, c_resp):
        assert resp["status"] == "internal_error"
        assert resp["stderr"] == "Unexpected execution service error."
        assert "/tmp/compiler_secret" not in resp["stderr"]
        assert "internal_host_path" not in resp["stderr"]


@pytest.mark.parametrize("returncode", [126, 127])
def test_compiled_run_126_and_127_remain_runtime_error(returncode, monkeypatch):
    specs = iter([
        (0, b"", b""),
        (returncode, b"", b"exit"),
    ])

    class SequencedPopen:
        def __init__(self, command, **_kwargs):
            rc, out, err = next(specs)
            self.pid = 999999
            self.returncode = rc
            self.stdin = io.BytesIO()
            self.stdout = io.BytesIO(out)
            self.stderr = io.BytesIO(err)

        def wait(self, timeout=None):
            return self.returncode

        def kill(self):
            pass

    monkeypatch.setattr(executor.subprocess, "Popen", SequencedPopen)

    resp = executor.execute_c("int main() { return 127; }")
    assert resp["status"] == "runtime_error"
    assert resp["compile_output"] == ""


def test_output_truncation(monkeypatch):
    huge = b"A" * (executor.MAX_OUTPUT_CHARS + 500)
    monkeypatch.setattr(
        executor.subprocess,
        "Popen",
        _make_fake_popen_cls(returncode=0, stdout=huge, stderr=b""),
    )

    response = executor.execute_python("print('A')")
    assert response["status"] == "accepted"
    assert response["stdout"].endswith("...[output truncated]")
    assert len(response["stdout"]) < len(huge)


@pytest.mark.parametrize("returncode", [126, 127])
@pytest.mark.parametrize("user_stderr", [b"", b"custom failure message\n"])
def test_interpreted_user_exit_126_127_returns_runtime_error(returncode, user_stderr, monkeypatch):
    monkeypatch.setattr(
        executor.subprocess,
        "Popen",
        _make_fake_popen_cls(returncode=returncode, stdout=b"before exit\n", stderr=user_stderr),
    )

    response = executor.execute_python(f"import sys; print('before exit'); sys.exit({returncode})")
    assert response["status"] == "runtime_error"
    assert response["stdout"] == "before exit\n"
    assert response["stderr"] == user_stderr.decode()
    assert response["time"] is not None


@pytest.mark.parametrize("returncode", [126, 127])
def test_debugger_user_exit_126_127_returns_runtime_error_with_events(returncode, monkeypatch):
    import app.services.debugger as debugger

    def fake_popen(command, **_kwargs):
        marker = next(
            arg.split("=", 1)[1]
            for arg in command
            if isinstance(arg, str) and arg.startswith("CS_DBG_MARKER=")
        )
        trace_payload = f"\n{marker}[{{\"step\": 1, \"event\": \"line\", \"line\": 1, \"function\": \"<module>\", \"locals\": {{}}}}]{marker}\n".encode()

        class DebugExitPopen:
            pid = 999998
            def __init__(self):
                self.stdin = io.BytesIO()
                self.stdout = io.BytesIO(b"dbg out\n")
                self.stderr = io.BytesIO(b"user dbg err\n" + trace_payload)

            def wait(self, timeout=None):
                return returncode

            def kill(self):
                pass

        return DebugExitPopen()

    monkeypatch.setattr(executor.subprocess, "Popen", fake_popen)

    response = debugger.debug_python_trace(f"import sys; sys.exit({returncode})", breakpoints=[])
    assert response["status"] == "runtime_error"
    assert response["stdout"] == "dbg out\n"
    assert response["stderr"] == "user dbg err"
    assert len(response["events"]) == 1
    assert response["time"] is not None
