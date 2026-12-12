import subprocess
import pytest
import app.services.executor as executor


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
    result = subprocess.CompletedProcess(
        args=[],
        returncode=125,
        stdout="",
        stderr="Cannot connect to the Docker daemon",
    )

    monkeypatch.setattr(
        executor.subprocess,
        "run",
        lambda *args, **kwargs: result,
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
    monkeypatch.setattr(
        executor.subprocess,
        "run",
        lambda *args, **kwargs: (_ for _ in ()).throw(FileNotFoundError()),
    )

    response = execute(source_code)

    assert response["status"] == "docker_unavailable"


@pytest.mark.parametrize("returncode", [125, 126, 127])
def test_compiler_docker_invocation_failure(returncode, monkeypatch):
    result = subprocess.CompletedProcess(
        args=[],
        returncode=returncode,
        stdout="",
        stderr="Permission denied",
    )

    monkeypatch.setattr(
        executor.subprocess,
        "run",
        lambda *args, **kwargs: result,
    )

    response = executor.execute_c("int main() { return 0; }")

    assert response["status"] == "internal_error"
    assert response["stderr"] == "Permission denied"
    assert response["compile_output"] == ""


def assert_docker_security_flags(command, memory):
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

    def fake_run(command, **kwargs):
        commands.append(command)
        return subprocess.CompletedProcess(
            args=command,
            returncode=0,
            stdout="",
            stderr="",
        )

    monkeypatch.setattr(executor.subprocess, "run", fake_run)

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

    def fake_run(command, **kwargs):
        commands.append(command)
        barrier.wait(timeout=10)

        return subprocess.CompletedProcess(
            args=command,
            returncode=0,
            stdout="ok",
            stderr="",
        )

    monkeypatch.setattr(executor.subprocess, "run", fake_run)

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
    unavailable = subprocess.CompletedProcess(
        args=[],
        returncode=125,
        stdout="",
        stderr="Cannot connect to the Docker daemon",
    )
    monkeypatch.setattr(executor.subprocess, "run", lambda *args, **kwargs: unavailable)
    assert execute(source_code)["status"] == "docker_unavailable"

    monkeypatch.setattr(
        executor.subprocess,
        "run",
        lambda *args, **kwargs: (_ for _ in ()).throw(FileNotFoundError()),
    )
    assert execute(source_code)["status"] == "docker_unavailable"


@pytest.mark.parametrize("returncode", [125, 126, 127])
def test_python_docker_invocation_failure(returncode, monkeypatch):
    result = subprocess.CompletedProcess(
        args=[],
        returncode=returncode,
        stdout="",
        stderr="docker invocation error",
    )
    monkeypatch.setattr(executor.subprocess, "run", lambda *args, **kwargs: result)

    response = executor.execute_python("print('hi')")
    assert response["status"] == "internal_error"
    assert response["stderr"] == "docker invocation error"
    assert response["time"] is None


def test_run_stage_docker_125_returns_internal_error(monkeypatch):
    calls = iter([
        subprocess.CompletedProcess(args=[], returncode=0, stdout="", stderr=""),
        subprocess.CompletedProcess(
            args=[], returncode=125, stdout="", stderr="docker daemon error"
        ),
    ])
    monkeypatch.setattr(executor.subprocess, "run", lambda *args, **kwargs: next(calls))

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
    def fake_run(command, **kwargs):
        if command[:2] == ["docker", "kill"]:
            raise subprocess.TimeoutExpired(command, 3)
        raise subprocess.TimeoutExpired(command, expected_time)

    monkeypatch.setattr(executor.subprocess, "run", fake_run)

    response = execute(source_code)
    assert response["status"] == "time_limit_exceeded"
    assert response["stderr"] == "Execution time limit exceeded"
    assert response["time"] == expected_time


def test_compile_stage_timeout_kills_compile_container(monkeypatch):
    killed = []
    monkeypatch.setattr(executor.uuid, "uuid4", lambda: "fixed-id")

    def fake_run(command, **kwargs):
        if command[:2] == ["docker", "kill"]:
            killed.append(command[2])
            return subprocess.CompletedProcess(args=command, returncode=0, stdout="", stderr="")
        raise subprocess.TimeoutExpired(command, 5)

    monkeypatch.setattr(executor.subprocess, "run", fake_run)

    response = executor.execute_cpp("int main() { return 0; }")
    assert response["status"] == "time_limit_exceeded"
    assert response["time"] == 5.0
    assert killed == ["compiler-fixed-id-compile"]


def test_shared_deadline_passes_remaining_time_to_run_stage(monkeypatch):
    timeouts = []
    tick = iter([100.0, 100.1, 103.5, 104.0])
    monkeypatch.setattr(executor.time, "perf_counter", lambda: next(tick))

    def fake_run(command, **kwargs):
        timeouts.append(kwargs["timeout"])
        return subprocess.CompletedProcess(args=command, returncode=0, stdout="ok", stderr="")

    monkeypatch.setattr(executor.subprocess, "run", fake_run)

    response = executor.execute_c("int main() { return 0; }")
    assert response["status"] == "accepted"
    assert len(timeouts) == 2
    assert timeouts[0] == pytest.approx(4.9, abs=0.05)
    assert timeouts[1] == pytest.approx(1.5, abs=0.05)


def test_expired_deadline_after_compile_skips_run_stage(monkeypatch):
    commands = []
    tick = iter([100.0, 100.1, 105.5])
    monkeypatch.setattr(executor.time, "perf_counter", lambda: next(tick))

    def fake_run(command, **kwargs):
        commands.append(command)
        return subprocess.CompletedProcess(args=command, returncode=0, stdout="", stderr="")

    monkeypatch.setattr(executor.subprocess, "run", fake_run)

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


def test_output_truncation(monkeypatch):
    huge = "A" * (executor.MAX_OUTPUT_CHARS + 500)
    result = subprocess.CompletedProcess(args=[], returncode=0, stdout=huge, stderr="")
    monkeypatch.setattr(executor.subprocess, "run", lambda *args, **kwargs: result)

    response = executor.execute_python("print('A')")
    assert response["status"] == "accepted"
    assert response["stdout"].endswith("...[output truncated]")
    assert len(response["stdout"]) < len(huge)
