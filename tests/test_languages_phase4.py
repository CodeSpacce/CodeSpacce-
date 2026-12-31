"""Comprehensive unit tests for Phase 4 language registry and JS/PHP/Ruby/Go support."""

from concurrent.futures import ThreadPoolExecutor
import io
import os
import subprocess
from threading import Barrier
import pytest
from fastapi.testclient import TestClient

from app.main import app
import app.services.executor as executor
from app.services.languages import (
    LANGUAGE_REGISTRY,
    get_language_spec,
    get_operational_languages,
    is_docker_image_local,
    normalize_language,
    supported_languages_detail,
)
from tests.test_executor_failures import assert_docker_security_flags

client = TestClient(app)


def test_language_registry_contains_eight_canonical_specs():
    assert list(LANGUAGE_REGISTRY.keys()) == [
        "python",
        "c",
        "cpp",
        "java",
        "javascript",
        "php",
        "ruby",
        "go",
    ]
    assert LANGUAGE_REGISTRY["python"].timeout_seconds == 5
    assert LANGUAGE_REGISTRY["c"].timeout_seconds == 5
    assert LANGUAGE_REGISTRY["cpp"].timeout_seconds == 5
    assert LANGUAGE_REGISTRY["java"].timeout_seconds == 8

    js = LANGUAGE_REGISTRY["javascript"]
    assert js.source_filename == "main.js"
    assert js.extension == ".js"
    assert js.docker_image == "node:24-bookworm-slim"
    assert js.runtime_type == "interpreted"
    assert js.compile_command is None
    assert js.execute_command == ("node", "/workspace/main.js")
    assert js.memory_limit == "256m"
    assert js.timeout_seconds == 5
    assert js.runtime_verified is True

    php = LANGUAGE_REGISTRY["php"]
    assert php.source_filename == "main.php"
    assert php.extension == ".php"
    assert php.docker_image == "php:8.4-cli"
    assert php.runtime_type == "interpreted"
    assert php.compile_command is None
    assert php.execute_command == ("php", "/workspace/main.php")
    assert php.memory_limit == "256m"
    assert php.timeout_seconds == 5
    assert php.runtime_verified is True

    ruby = LANGUAGE_REGISTRY["ruby"]
    assert ruby.source_filename == "main.rb"
    assert ruby.extension == ".rb"
    assert ruby.docker_image == "ruby:3.4-slim"
    assert ruby.runtime_type == "interpreted"
    assert ruby.compile_command is None
    assert ruby.execute_command == ("ruby", "/workspace/main.rb")
    assert ruby.memory_limit == "256m"
    assert ruby.timeout_seconds == 5
    assert ruby.runtime_verified is True

    go = LANGUAGE_REGISTRY["go"]
    assert go.source_filename == "main.go"
    assert go.extension == ".go"
    assert go.docker_image == "golang:1.26-bookworm"
    assert go.runtime_type == "compiled"
    assert go.compile_command == ("go", "build", "-o", "/workspace/__codespacce_build__/main", "/workspace/main.go")
    assert go.execute_command == ("/workspace/__codespacce_build__/main",)
    assert go.memory_limit == "512m"
    assert go.timeout_seconds == 50
    assert go.tmpfs_spec == "/tmp:rw,nosuid,nodev,size=128m"
    assert go.runtime_verified is True
    env_dict = dict(go.env_vars)
    assert env_dict["GOPROXY"] == "off"
    assert env_dict["GOSUMDB"] == "off"
    assert env_dict["GOTOOLCHAIN"] == "local"
    assert env_dict["CGO_ENABLED"] == "0"
    assert env_dict["GOCACHE"] == "/tmp/go-build"
    assert env_dict["HOME"] == "/tmp"
    assert env_dict["TMPDIR"] == "/tmp"
    assert env_dict["GOTMPDIR"] == "/tmp"


def test_operational_languages_policy_and_image_probe(monkeypatch):
    monkeypatch.delenv("COMPILER_OPERATIONAL_LANGUAGES", raising=False)
    monkeypatch.setattr("app.services.languages.is_docker_image_local", lambda _img: True)
    assert get_operational_languages() == [
        "python", "c", "cpp", "java", "javascript", "php", "ruby", "go"
    ]

    monkeypatch.setenv("COMPILER_OPERATIONAL_LANGUAGES", "python, javascript, unknown, go")
    assert get_operational_languages() == ["python", "javascript", "go"]
    resp = client.get("/languages")
    assert resp.status_code == 200
    assert resp.json() == {"languages": ["python", "javascript", "go"]}

    # Missing image is never falsely advertised even when listed in COMPILER_OPERATIONAL_LANGUAGES
    monkeypatch.setattr(
        "app.services.languages.is_docker_image_local",
        lambda img: img != "golang:1.26-bookworm",
    )
    assert get_operational_languages() == ["python", "javascript"]

    # Docker daemon unavailable / inspection error fails closed cleanly
    monkeypatch.delenv("COMPILER_OPERATIONAL_LANGUAGES", raising=False)
    monkeypatch.setattr(
        "app.services.languages.subprocess.run",
        lambda *_a, **_kw: (_ for _ in ()).throw(FileNotFoundError("docker missing")),
    )
    # Restore real is_docker_image_local behavior against patched subprocess.run
    import app.services.languages as lang_mod
    monkeypatch.undo()
    monkeypatch.setattr(
        lang_mod.subprocess,
        "run",
        lambda *_a, **_kw: subprocess.CompletedProcess([], 0, b"", b""),
    )
    assert is_docker_image_local("node:24-bookworm-slim") is True

    monkeypatch.setattr(
        lang_mod.subprocess,
        "run",
        lambda *_a, **_kw: subprocess.CompletedProcess([], 1, b"", b"No such image"),
    )
    assert is_docker_image_local("node:24-bookworm-slim") is False
    assert get_operational_languages() == []

    monkeypatch.setattr(
        lang_mod.subprocess,
        "run",
        lambda *_a, **_kw: (_ for _ in ()).throw(subprocess.TimeoutExpired(["docker"], 1.5)),
    )
    assert is_docker_image_local("node:24-bookworm-slim") is False
    assert get_operational_languages() == []


@pytest.mark.parametrize(
    "raw_language,expected",
    [
        ("javascript", "javascript"),
        ("  JAVASCRIPT  ", "javascript"),
        ("Php", "php"),
        ("\tRUBY\n", "ruby"),
        (" Go ", "go"),
    ],
)
def test_language_normalization_and_lookup(raw_language, expected):
    assert normalize_language(raw_language) == expected
    assert get_language_spec(raw_language) is LANGUAGE_REGISTRY[expected]


@pytest.mark.parametrize(
    "unsupported",
    ["js", "py", "rb", "golang", "c++", "rust", "typescript", "kotlin", "csharp", "c#"],
)
def test_aliases_and_unsupported_languages_rejected(unsupported):
    resp = client.post(
        "/execute",
        json={"language": unsupported, "source_code": "print(1)"},
    )
    assert resp.status_code == 400
    assert resp.json()["detail"] == supported_languages_detail()


@pytest.mark.parametrize(
    "language,image,source_file,cmd_tail,memory,timeout_val,sample_code",
    [
        ("javascript", "node:24-bookworm-slim", "main.js", ["node", "/workspace/main.js"], "256m", 5.0, "console.log('hi')"),
        ("php", "php:8.4-cli", "main.php", ["php", "/workspace/main.php"], "256m", 5.0, "<?php echo 'hi';"),
        ("ruby", "ruby:3.4-slim", "main.rb", ["ruby", "/workspace/main.rb"], "256m", 5.0, "puts 'hi'"),
    ],
)
def test_interpreted_new_languages_command_io_and_unicode(
    language, image, source_file, cmd_tail, memory, timeout_val, sample_code, monkeypatch
):
    recorded = {}

    class CapturingPopen:
        def __init__(self, command, **_kwargs):
            recorded["command"] = command
            recorded["src_exists"] = os.path.exists(
                os.path.join(
                    command[command.index("--mount") + 1].split("src=")[1].split(",dst=")[0],
                    source_file,
                )
            )
            self.pid = 777001
            self.stdin = io.BytesIO()
            self.stdout = io.BytesIO("नमस्ते Neel\n".encode("utf-8"))
            self.stderr = io.BytesIO(b"")
            self.returncode = 0

        def wait(self, timeout=None):
            recorded["wait_timeout"] = timeout
            return 0

        def kill(self):
            pass

    monkeypatch.setattr(executor.subprocess, "Popen", CapturingPopen)
    resp = client.post(
        "/execute",
        json={"language": f"  {language.upper()} ", "source_code": sample_code, "stdin": "Neel\n"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "accepted"
    assert body["stdout"] == "नमस्ते Neel\n"
    assert body["stderr"] == ""
    assert body["compile_output"] == ""
    assert body["memory"] is None

    cmd = recorded["command"]
    assert recorded["src_exists"] is True
    assert_docker_security_flags(cmd, memory)
    assert cmd[cmd.index("--pull") + 1] == "never"
    assert cmd[cmd.index("--tmpfs") + 1] == "/tmp:rw,nosuid,nodev,size=64m"
    assert image in cmd
    assert cmd[-len(cmd_tail):] == cmd_tail
    assert recorded["wait_timeout"] == pytest.approx(timeout_val, abs=0.2)


def test_go_compile_and_run_commands_env_tmpfs_and_deadline(monkeypatch):
    commands = []
    timeouts = []
    workspaces = []

    class GoPopen:
        def __init__(self, command, **_kwargs):
            commands.append(command)
            mount_arg = command[command.index("--mount") + 1]
            src_dir = mount_arg.split("src=")[1].split(",dst=")[0]
            workspaces.append(src_dir)
            self.pid = 777002
            self.stdin = io.BytesIO()
            self.stdout = io.BytesIO("Go नमस्ते\n".encode("utf-8") if len(commands) == 2 else b"")
            self.stderr = io.BytesIO(b"")
            self.returncode = 0

        def wait(self, timeout=None):
            timeouts.append(timeout)
            return 0

        def kill(self):
            pass

    monkeypatch.setattr(executor.subprocess, "Popen", GoPopen)
    resp = client.post(
        "/execute",
        json={
            "language": "go",
            "source_code": 'package main\nimport "fmt"\nfunc main(){ fmt.Println("Go नमस्ते") }\n',
            "stdin": "input-data",
        },
    )
    assert resp.status_code == 200
    assert resp.json()["status"] == "accepted"
    assert resp.json()["stdout"] == "Go नमस्ते\n"
    assert len(commands) == 2
    assert timeouts[0] == pytest.approx(50.0, abs=0.2)
    assert timeouts[1] <= timeouts[0]

    compile_cmd, run_cmd = commands
    for cmd in commands:
        assert_docker_security_flags(cmd, "512m")
        assert cmd[cmd.index("--pull") + 1] == "never"
        assert cmd[cmd.index("--tmpfs") + 1] == "/tmp:rw,nosuid,nodev,size=128m"
        assert "golang:1.26-bookworm" in cmd
        assert "GOPROXY=off" in cmd
        assert "GOSUMDB=off" in cmd
        assert "GOTOOLCHAIN=local" in cmd
        assert "CGO_ENABLED=0" in cmd
        assert "GOCACHE=/tmp/go-build" in cmd
        assert "GOTMPDIR=/tmp" in cmd
        assert "HOME=/tmp" in cmd

    assert compile_cmd[-5:] == ["go", "build", "-o", "/workspace/__codespacce_build__/main", "/workspace/main.go"]
    assert run_cmd[-1:] == ["/workspace/__codespacce_build__/main"]
    assert compile_cmd[compile_cmd.index("--name") + 1].endswith("-compile")
    assert run_cmd[run_cmd.index("--name") + 1].endswith("-run")
    assert not os.path.exists(workspaces[0])


def test_go_compilation_error_skips_run_stage(monkeypatch):
    commands = []

    class GoCompileFailPopen:
        def __init__(self, command, **_kwargs):
            commands.append(command)
            self.pid = 777003
            self.stdin = io.BytesIO()
            self.stdout = io.BytesIO(b"")
            self.stderr = io.BytesIO(b"./main.go:3:1: syntax error: unexpected EOF\n")
            self.returncode = 1

        def wait(self, timeout=None):
            return 1

        def kill(self):
            pass

    monkeypatch.setattr(executor.subprocess, "Popen", GoCompileFailPopen)
    resp = executor.execute_go("package main\nfunc main( {\n")
    assert resp["status"] == "compilation_error"
    assert "syntax error" in resp["compile_output"]
    assert len(commands) == 1


@pytest.mark.parametrize(
    "fn,code,err_bytes",
    [
        (executor.execute_javascript, "console.log(", b"SyntaxError: Unexpected end of input\n"),
        (executor.execute_php, "<?php echo ;", b"Parse error: syntax error\n"),
        (executor.execute_ruby, "puts (", b"SyntaxError: unexpected end-of-input\n"),
        (executor.execute_go, 'package main\nfunc main(){ panic("boom") }', b"panic: boom\n"),
    ],
)
def test_new_languages_runtime_and_syntax_errors(fn, code, err_bytes, monkeypatch):
    call_idx = 0

    class RuntimeFailPopen:
        def __init__(self, command, **_kwargs):
            nonlocal call_idx
            call_idx += 1
            self.pid = 777004
            self.stdin = io.BytesIO()
            self.stdout = io.BytesIO(b"")
            is_compile = fn is executor.execute_go and call_idx == 1
            self.returncode = 0 if is_compile else 1
            self.stderr = io.BytesIO(b"" if is_compile else err_bytes)

        def wait(self, timeout=None):
            return self.returncode

        def kill(self):
            pass

    monkeypatch.setattr(executor.subprocess, "Popen", RuntimeFailPopen)
    res = fn(code)
    assert res["status"] == "runtime_error"
    assert res["stderr"] != ""
    assert res["compile_output"] == ""


@pytest.mark.parametrize(
    "fn,expected_timeout",
    [
        (executor.execute_javascript, 5.0),
        (executor.execute_php, 5.0),
        (executor.execute_ruby, 5.0),
        (executor.execute_go, 50.0),
    ],
)
def test_new_languages_timeout_and_cleanup_release_semaphore(fn, expected_timeout, monkeypatch):
    killed = []

    class TimeoutPopen:
        def __init__(self, command, **_kwargs):
            self.command = command
            self.pid = 777005
            self.stdin = io.BytesIO()
            self.stdout = io.BytesIO()
            self.stderr = io.BytesIO()

        def wait(self, timeout=None):
            raise subprocess.TimeoutExpired(self.command, timeout)

        def kill(self):
            pass

    def fake_run(cmd, **_kwargs):
        if cmd[:2] == ["docker", "kill"]:
            killed.append(cmd[2])
            return subprocess.CompletedProcess(cmd, 0, "", "")
        if cmd[:2] == ["docker", "inspect"]:
            return subprocess.CompletedProcess(cmd, 1, "", "No such object")
        return subprocess.CompletedProcess(cmd, 0, "", "")

    monkeypatch.setattr(executor.subprocess, "Popen", TimeoutPopen)
    monkeypatch.setattr(executor.subprocess, "run", fake_run)
    if hasattr(executor.os, "killpg"):
        monkeypatch.setattr(executor.os, "killpg", lambda *_a: None)

    res = fn("while (true) {}")
    assert res["status"] == "time_limit_exceeded"
    assert res["stderr"] == "Execution time limit exceeded"
    assert res["time"] == expected_timeout
    assert len(killed) == 1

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


@pytest.mark.parametrize(
    "fn,label",
    [
        (executor.execute_javascript, "JavaScript"),
        (executor.execute_php, "PHP"),
        (executor.execute_ruby, "Ruby"),
        (executor.execute_go, "Go"),
    ],
)
def test_missing_local_image_and_docker_unavailable(fn, label, monkeypatch):
    class MissingImagePopen:
        def __init__(self, command, **_kwargs):
            self.pid = 777006
            self.stdin = io.BytesIO()
            self.stdout = io.BytesIO(b"")
            self.stderr = io.BytesIO(b"Unable to find image 'missing:latest' locally\n")
            self.returncode = 125

        def wait(self, timeout=None):
            return 125

        def kill(self):
            pass

    monkeypatch.setattr(executor.subprocess, "Popen", MissingImagePopen)
    res = fn("x")
    assert res["status"] == "internal_error"
    assert res["stderr"] == f"Runtime image for {label} is not installed locally."

    class UnavailablePopen:
        def __init__(self, command, **_kwargs):
            self.pid = 777007
            self.stdin = io.BytesIO()
            self.stdout = io.BytesIO(b"")
            self.stderr = io.BytesIO(b"Cannot connect to the Docker daemon\n")
            self.returncode = 125

        def wait(self, timeout=None):
            return 125

        def kill(self):
            pass

    monkeypatch.setattr(executor.subprocess, "Popen", UnavailablePopen)
    assert fn("x")["status"] == "docker_unavailable"

    def raise_missing(*_a, **_kw):
        raise FileNotFoundError("docker missing")

    monkeypatch.setattr(executor.subprocess, "Popen", raise_missing)
    assert fn("x")["status"] == "docker_unavailable"


def test_mixed_language_concurrency_isolation(monkeypatch):
    barrier = Barrier(4)
    recorded_names = []
    recorded_workspaces = []

    use_barrier = True

    class MixedPopen:
        def __init__(self, command, **_kwargs):
            name = command[command.index("--name") + 1]
            recorded_names.append(name)
            mount_arg = command[command.index("--mount") + 1]
            src_dir = mount_arg.split("src=")[1].split(",dst=")[0]
            recorded_workspaces.append(src_dir)
            if use_barrier and not name.endswith("-compile"):
                barrier.wait(timeout=5)
            self.pid = 777008
            self.stdin = io.BytesIO()
            self.stdout = io.BytesIO(f"out:{name[:12]}:{os.path.basename(src_dir)}".encode("utf-8"))
            self.stderr = io.BytesIO(b"")
            self.returncode = 0

        def wait(self, timeout=None):
            return 0

        def kill(self):
            pass

    monkeypatch.setattr(executor.subprocess, "Popen", MixedPopen)

    calls = [
        (executor.execute_javascript, "console.log('js')"),
        (executor.execute_php, "<?php echo 'php';"),
        (executor.execute_ruby, "puts 'rb'"),
        (executor.execute_python, "print('py')"),
    ]
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda item: item[0](item[1]), calls))

    use_barrier = False
    assert all(r["status"] == "accepted" for r in results)
    assert len(set(recorded_names)) == 4
    assert len(set(recorded_workspaces)) == 4
    assert all(not os.path.exists(ws) for ws in recorded_workspaces)
    assert executor.execute_go('package main\nfunc main(){}')["status"] == "accepted"


@pytest.mark.parametrize(
    "rc,raw_stderr,expected_msg",
    [
        (
            125,
            b"docker: permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock",
            "Docker execution failed due to a daemon permission error.",
        ),
        (
            125,
            b"unknown flag: --bad-secret-flag /home/neel/workspace",
            "Invalid Docker execution configuration.",
        ),
        (
            125,
            b"docker: Error response from daemon: invalid mount config for /tmp/compiler_secret",
            "Invalid Docker execution configuration.",
        ),
        (
            125,
            b"Error invoking compiler-12345 container on /var/lib/docker",
            "Docker execution invocation failed.",
        ),
    ],
)
def test_sanitized_docker_invocation_error_classification(rc, raw_stderr, expected_msg, monkeypatch):
    class RawFailPopen:
        def __init__(self, command, **_kwargs):
            self.pid = 777009
            self.stdin = io.BytesIO()
            self.stdout = io.BytesIO(b"")
            self.stderr = io.BytesIO(raw_stderr)
            self.returncode = rc

        def wait(self, timeout=None):
            return rc

        def kill(self):
            pass

    monkeypatch.setattr(executor.subprocess, "Popen", RawFailPopen)
    res = executor.execute_javascript("console.log(1)")
    assert res["status"] == "internal_error"
    assert res["stderr"] == expected_msg
    assert "/var/run/docker.sock" not in res["stderr"]
    assert "/tmp/compiler_secret" not in res["stderr"]
    assert "/home/neel" not in res["stderr"]
