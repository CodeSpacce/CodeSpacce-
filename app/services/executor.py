from dataclasses import dataclass
import logging
import os
import signal
import subprocess
import tempfile
import threading
import time
import uuid

logger = logging.getLogger(__name__)

MAX_CONCURRENT_EXECUTIONS = 4
EXECUTION_QUEUE_TIMEOUT_SECONDS = 30
MAX_OUTPUT_CHARS = 262_144
MAX_OUTPUT_BYTES = 1_048_576
READ_CHUNK_BYTES = 16 * 1024
_POST_TIMEOUT_JOIN_SECONDS = 2.0
_CLEANUP_BUDGET_SECONDS = 3.0
_CLI_GRACEFUL_EXIT_SECONDS = 0.5
_CONTAINER_REMOVE_POLL_SECONDS = 0.05

_execution_semaphore = threading.BoundedSemaphore(MAX_CONCURRENT_EXECUTIONS)


@dataclass(frozen=True)
class _BoundedProcessResult:
    returncode: int
    stdout: str
    stderr: str
    stdout_truncated: bool = False
    stderr_truncated: bool = False
    stdout_bytes_observed: int = 0
    stderr_bytes_observed: int = 0


def _internal_error_result(stderr):
    return {
        "status": "internal_error",
        "stdout": "",
        "stderr": stderr,
        "compile_output": "",
        "time": None,
        "memory": None,
    }


def _truncate_output(text, *, byte_truncated=False):
    if not byte_truncated and len(text) <= MAX_OUTPUT_CHARS:
        return text
    return text[:MAX_OUTPUT_CHARS] + "\n...[output truncated]"


def _combine_compile_output(compile_result):
    stderr_text = compile_result.stderr
    stdout_text = compile_result.stdout
    stderr_truncated = getattr(compile_result, "stderr_truncated", False)
    stdout_truncated = getattr(compile_result, "stdout_truncated", False)

    if stderr_text and stdout_text:
        if stderr_truncated or len(stderr_text) >= MAX_OUTPUT_CHARS:
            return _truncate_output(stderr_text, byte_truncated=True)
        separator = "" if stderr_text.endswith("\n") else "\n"
        remaining = MAX_OUTPUT_CHARS - len(stderr_text) - len(separator)
        if remaining <= 0:
            return _truncate_output(stderr_text, byte_truncated=True)
        stdout_slice = stdout_text[: remaining + 1]
        combined_truncated = (
            stdout_truncated or len(stdout_text) > remaining
        )
        return _truncate_output(
            f"{stderr_text}{separator}{stdout_slice}",
            byte_truncated=combined_truncated,
        )

    if stderr_text:
        return _truncate_output(stderr_text, byte_truncated=stderr_truncated)
    return _truncate_output(stdout_text, byte_truncated=stdout_truncated)


def is_docker_unavailable(result):
    error = result.stderr.lower()

    docker_errors = [
        "cannot connect to the docker daemon",
        "is the docker daemon running",
        "error during connect",
        "failed to connect to the docker api",
    ]

    return result.returncode == 125 and any(
        message in error for message in docker_errors
    )


def docker_unavailable_result():
    return {
        "status": "docker_unavailable",
        "stdout": "",
        "stderr": "Docker service is unavailable. Please try again later.",
        "compile_output": "",
        "time": None,
        "memory": None,
    }


def _drain_bounded_stream(stream, buf, max_bytes, chunk_bytes, state, errors):
    """Consume a binary pipe in chunks, retaining up to max_bytes and draining excess."""
    observed = 0
    truncated = False
    try:
        while True:
            chunk = stream.read(chunk_bytes)
            if not chunk:
                break
            observed += len(chunk)
            remaining = max_bytes - len(buf)
            if remaining > 0:
                if len(chunk) <= remaining:
                    buf.extend(chunk)
                else:
                    buf.extend(chunk[:remaining])
                    truncated = True
            else:
                truncated = True
    except BaseException as exc:  # noqa: BLE001
        errors.append(exc)
    finally:
        state["observed"] = observed
        state["truncated"] = truncated
        try:
            stream.close()
        except OSError:
            pass


def _write_bounded_stdin(stdin_stream, stdin_bytes, chunk_bytes, errors):
    """Write stdin bytes in chunks without blocking cleanup on early child exit."""
    try:
        view = memoryview(stdin_bytes)
        offset = 0
        total = len(stdin_bytes)
        while offset < total:
            end = min(offset + chunk_bytes, total)
            try:
                written = stdin_stream.write(view[offset:end])
                if written is None:
                    offset = end
                elif written == 0:
                    raise OSError("Zero bytes written to child stdin")
                else:
                    offset += written
            except (BrokenPipeError, OSError):
                break
    except BaseException as exc:  # noqa: BLE001
        errors.append(exc)
    finally:
        try:
            stdin_stream.close()
        except OSError:
            pass


def _kill_process_and_container(proc, container_name):
    """Terminate the owned container, let CLI exit cleanly if possible, then escalate."""
    cleanup_deadline = time.monotonic() + _CLEANUP_BUDGET_SECONDS

    if container_name is not None:
        _kill_container_best_effort(
            container_name,
            timeout=max(0.2, cleanup_deadline - time.monotonic()),
        )

    cli_exited = False
    grace_remaining = min(
        _CLI_GRACEFUL_EXIT_SECONDS,
        max(0.0, cleanup_deadline - time.monotonic()),
    )
    if grace_remaining > 0:
        try:
            proc.wait(timeout=grace_remaining)
            cli_exited = True
        except (subprocess.TimeoutExpired, OSError):
            pass

    if not cli_exited:
        try:
            if hasattr(os, "killpg"):
                os.killpg(proc.pid, signal.SIGKILL)
            else:
                proc.kill()
        except (ProcessLookupError, PermissionError, OSError):
            try:
                proc.kill()
            except OSError:
                pass
        reap_remaining = max(0.1, cleanup_deadline - time.monotonic())
        try:
            proc.wait(timeout=reap_remaining)
        except (subprocess.TimeoutExpired, OSError):
            pass

    if container_name is not None:
        _ensure_container_removed(container_name, deadline=cleanup_deadline)


def _join_worker_threads(threads, deadline=None):
    """Join worker threads bounded by deadline (or short post-kill grace)."""
    for thread in threads:
        if thread is None or not thread.is_alive():
            continue
        if deadline is None:
            wait_time = _POST_TIMEOUT_JOIN_SECONDS
        else:
            wait_time = max(0.0, deadline - time.monotonic())
        thread.join(timeout=wait_time)


def _close_stream_quietly(stream):
    if stream is None:
        return
    try:
        stream.close()
    except OSError:
        pass


def _abort_and_cleanup(proc, container_name, threads):
    _kill_process_and_container(proc, container_name)
    _join_worker_threads(threads, deadline=None)
    for thread, stream in zip(threads, (proc.stdout, proc.stderr, proc.stdin)):
        if thread is None or not thread.is_alive():
            _close_stream_quietly(stream)


def _run_bounded_docker(
    command,
    *,
    input_text="",
    timeout_seconds=5.0,
    container_name=None,
    max_output_bytes=MAX_OUTPUT_BYTES,
    chunk_bytes=READ_CHUNK_BYTES,
):
    """Run a child command via Popen with per-stream byte caps and monotonic deadlines."""
    deadline = time.monotonic() + float(timeout_seconds)
    stdin_bytes = input_text.encode("utf-8", errors="replace") if input_text else b""
    use_stdin_pipe = len(stdin_bytes) > 0

    proc = subprocess.Popen(
        command,
        stdin=subprocess.PIPE if use_stdin_pipe else subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        bufsize=0,
        start_new_session=True,
    )

    stdout_buf = bytearray()
    stderr_buf = bytearray()
    stdout_state = {"observed": 0, "truncated": False}
    stderr_state = {"observed": 0, "truncated": False}
    reader_errors = []
    writer_errors = []

    stdout_thread = threading.Thread(
        target=_drain_bounded_stream,
        args=(proc.stdout, stdout_buf, max_output_bytes, chunk_bytes, stdout_state, reader_errors),
        daemon=True,
    )
    stderr_thread = threading.Thread(
        target=_drain_bounded_stream,
        args=(proc.stderr, stderr_buf, max_output_bytes, chunk_bytes, stderr_state, reader_errors),
        daemon=True,
    )
    stdin_thread = None
    if use_stdin_pipe and proc.stdin is not None:
        stdin_thread = threading.Thread(
            target=_write_bounded_stdin,
            args=(proc.stdin, stdin_bytes, chunk_bytes, writer_errors),
            daemon=True,
        )

    threads = (stdout_thread, stderr_thread, stdin_thread)
    stdout_thread.start()
    stderr_thread.start()
    if stdin_thread is not None:
        stdin_thread.start()

    try:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise subprocess.TimeoutExpired(command, timeout_seconds)

        returncode = proc.wait(timeout=remaining)

        _join_worker_threads((stdout_thread, stderr_thread), deadline=deadline)
        if stdout_thread.is_alive() or stderr_thread.is_alive():
            raise subprocess.TimeoutExpired(command, timeout_seconds)

        if stdin_thread is not None and stdin_thread.is_alive():
            stdin_thread.join(timeout=max(0.0, deadline - time.monotonic()))
            if stdin_thread.is_alive():
                raise subprocess.TimeoutExpired(command, timeout_seconds)

    except BaseException:
        _abort_and_cleanup(proc, container_name, threads)
        raise

    if reader_errors:
        raise reader_errors[0]
    if writer_errors:
        raise writer_errors[0]

    stdout_text = bytes(stdout_buf).decode("utf-8", errors="replace")
    stderr_text = bytes(stderr_buf).decode("utf-8", errors="replace")

    return _BoundedProcessResult(
        returncode=returncode,
        stdout=stdout_text,
        stderr=stderr_text,
        stdout_truncated=stdout_state["truncated"],
        stderr_truncated=stderr_state["truncated"],
        stdout_bytes_observed=stdout_state["observed"],
        stderr_bytes_observed=stderr_state["observed"],
    )


def execute_python(source_code, stdin=""):
    if not _execution_semaphore.acquire(timeout=EXECUTION_QUEUE_TIMEOUT_SECONDS):
        return _internal_error_result(
            "Compiler service is busy. Please try again later."
        )

    try:
        execution_id = str(uuid.uuid4())
        container_name = f"compiler-{execution_id}"

        with tempfile.TemporaryDirectory(prefix="compiler_") as workdir:
            source_path = os.path.join(workdir, "main.py")

            with open(source_path, "w", encoding="utf-8") as file:
                file.write(source_code)

            command = _build_docker_command(
                container_name,
                "256m",
                workdir,
                "python:3.13-slim",
                ["python", "main.py"],
            )

            start_time = time.perf_counter()

            try:
                result = _run_bounded_docker(
                    command,
                    input_text=stdin,
                    timeout_seconds=5,
                    container_name=container_name,
                )

                elapsed_time = round(time.perf_counter() - start_time, 3)

                if is_docker_unavailable(result):
                    return docker_unavailable_result()

                if result.returncode in (125, 126, 127):
                    diagnostic = (
                        result.stderr
                        or result.stdout
                        or f"Docker execution failed with exit code {result.returncode}"
                    )
                    diagnostic_truncated = (
                        result.stderr_truncated
                        if result.stderr
                        else result.stdout_truncated
                    )
                    return _internal_error_result(
                        _truncate_output(diagnostic, byte_truncated=diagnostic_truncated)
                    )

                return {
                    "status": "accepted" if result.returncode == 0 else "runtime_error",
                    "stdout": _truncate_output(
                        result.stdout,
                        byte_truncated=result.stdout_truncated,
                    ),
                    "stderr": _truncate_output(
                        result.stderr,
                        byte_truncated=result.stderr_truncated,
                    ),
                    "compile_output": "",
                    "time": elapsed_time,
                    "memory": None,
                }

            except subprocess.TimeoutExpired:
                return {
                    "status": "time_limit_exceeded",
                    "stdout": "",
                    "stderr": "Execution time limit exceeded",
                    "compile_output": "",
                    "time": 5.0,
                    "memory": None,
                }

            except FileNotFoundError:
                return docker_unavailable_result()

            except Exception:
                logger.exception("Unexpected error during Python sandbox execution")
                return _internal_error_result("Unexpected execution service error.")
    finally:
        _execution_semaphore.release()


def _build_docker_command(container_name, memory, workdir, image, command):
    return [
        "docker", "run", "--rm", "-i",
        "--log-driver", "none",
        "--name", container_name,
        "--network", "none",
        "--memory", memory,
        "--memory-swap", memory,
        "--cpus", "1",
        "--pids-limit", "64",
        "--read-only",
        "--tmpfs", "/tmp:rw,nosuid,nodev,size=64m",
        "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges",
        "--user", f"{os.getuid()}:{os.getgid()}",
        "--mount", f"type=bind,src={workdir},dst=/workspace",
        "--workdir", "/workspace",
        image,
        *command,
    ]


def _kill_container_best_effort(container_name, timeout=3.0):
    try:
        result = subprocess.run(
            ["docker", "kill", container_name],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            timeout=timeout,
        )
        if result.returncode != 0:
            logger.debug(
                "docker kill exited non-zero (%s) during best-effort cleanup",
                result.returncode,
            )
    except Exception:
        logger.warning("docker kill failed during bounded container cleanup")


_KNOWN_CONTAINER_STATES = frozenset({
    "created",
    "running",
    "paused",
    "restarting",
    "removing",
    "exited",
    "dead",
})


def _is_not_found_error(stderr_text):
    err = (stderr_text or "").lower()
    return "no such object" in err or "no such container" in err


def _classify_inspect_result(inspect_result):
    """Classify a `docker inspect` result strictly without treating errors as removed."""
    if inspect_result.returncode == 0:
        status_text = (inspect_result.stdout or "").strip().lower()
        if status_text == "removing":
            return "removing"
        if status_text in _KNOWN_CONTAINER_STATES:
            return "exists"
        return "malformed"

    stderr_text = (inspect_result.stderr or "").lower()
    if _is_not_found_error(stderr_text):
        return "not_found"
    if is_docker_unavailable(inspect_result) or "cannot connect to the docker daemon" in stderr_text:
        return "daemon_unavailable"
    if "permission denied" in stderr_text or "access denied" in stderr_text:
        return "permission_denied"
    return "unknown_error"


def _ensure_container_removed(container_name, *, deadline):
    """Verify explicit absence of container_name within deadline."""
    rm_attempted = False
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            logger.warning("Container cleanup deadline expired before removal confirmed")
            return False

        try:
            inspect_result = subprocess.run(
                ["docker", "inspect", "-f", "{{.State.Status}}", container_name],
                stdin=subprocess.DEVNULL,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=min(1.0, max(0.1, remaining)),
            )
        except subprocess.TimeoutExpired:
            logger.warning("docker inspect timed out during container cleanup verification")
            return False
        except FileNotFoundError:
            logger.warning("Docker CLI missing during container cleanup verification")
            return False
        except Exception:
            logger.warning("docker inspect failed during container cleanup verification")
            return False

        classification = _classify_inspect_result(inspect_result)
        if classification == "not_found":
            return True
        if classification == "daemon_unavailable":
            logger.warning("Docker daemon unavailable during container cleanup verification")
            return False
        if classification == "permission_denied":
            logger.warning("Docker permission denied during container cleanup verification")
            return False
        if classification in ("malformed", "unknown_error"):
            logger.warning(
                "Unexpected docker inspect result (%s) during container cleanup verification",
                classification,
            )
            return False

        if classification == "exists":
            if rm_attempted:
                logger.warning("Container remained present after docker rm -f attempt")
                return False
            rm_attempted = True
            rm_remaining = max(0.1, deadline - time.monotonic())
            try:
                rm_result = subprocess.run(
                    ["docker", "rm", "-f", container_name],
                    stdin=subprocess.DEVNULL,
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    timeout=min(1.5, rm_remaining),
                )
            except subprocess.TimeoutExpired:
                logger.warning("docker rm -f timed out during container cleanup")
                return False
            except Exception:
                logger.warning("docker rm -f failed during container cleanup")
                return False
            if rm_result.returncode != 0 and not _is_not_found_error(rm_result.stderr):
                logger.warning(
                    "docker rm -f exited non-zero (%s) during container cleanup",
                    rm_result.returncode,
                )
                return False

        sleep_for = min(_CONTAINER_REMOVE_POLL_SECONDS, max(0.0, deadline - time.monotonic()))
        if sleep_for <= 0:
            logger.warning("Container cleanup deadline expired before removal confirmed")
            return False
        time.sleep(sleep_for)


def _execute_compiled(
    source_code,
    stdin,
    source_filename,
    image,
    memory,
    compile_command,
    run_command,
    timeout_seconds,
):
    if not _execution_semaphore.acquire(timeout=EXECUTION_QUEUE_TIMEOUT_SECONDS):
        return _internal_error_result(
            "Compiler service is busy. Please try again later."
        )

    try:
        execution_id = str(uuid.uuid4())
        compile_container = f"compiler-{execution_id}-compile"
        run_container = f"compiler-{execution_id}-run"

        with tempfile.TemporaryDirectory(prefix="compiler_") as workdir:
            source_path = os.path.join(workdir, source_filename)

            with open(source_path, "w", encoding="utf-8") as file:
                file.write(source_code)

            compile_docker_command = _build_docker_command(
                compile_container, memory, workdir, image, compile_command
            )
            run_docker_command = _build_docker_command(
                run_container, memory, workdir, image, run_command
            )

            start_time = time.perf_counter()
            deadline = start_time + timeout_seconds

            try:
                compile_timeout = deadline - time.perf_counter()
                if compile_timeout <= 0:
                    raise subprocess.TimeoutExpired(
                        compile_docker_command, timeout_seconds
                    )

                compile_result = _run_bounded_docker(
                    compile_docker_command,
                    input_text="",
                    timeout_seconds=compile_timeout,
                    container_name=compile_container,
                )

                if is_docker_unavailable(compile_result):
                    return docker_unavailable_result()

                if compile_result.returncode in (125, 126, 127):
                    diagnostic = (
                        compile_result.stderr
                        or compile_result.stdout
                        or f"Docker compilation invocation failed with exit code {compile_result.returncode}"
                    )
                    diagnostic_truncated = (
                        compile_result.stderr_truncated
                        if compile_result.stderr
                        else compile_result.stdout_truncated
                    )
                    return _internal_error_result(
                        _truncate_output(diagnostic, byte_truncated=diagnostic_truncated)
                    )

                if compile_result.returncode != 0:
                    elapsed_time = round(time.perf_counter() - start_time, 3)
                    return {
                        "status": "compilation_error",
                        "stdout": "",
                        "stderr": "",
                        "compile_output": _combine_compile_output(compile_result),
                        "time": elapsed_time,
                        "memory": None,
                    }

                remaining_timeout = deadline - time.perf_counter()
                if remaining_timeout <= 0:
                    raise subprocess.TimeoutExpired(
                        run_docker_command, timeout_seconds
                    )

                run_result = _run_bounded_docker(
                    run_docker_command,
                    input_text=stdin,
                    timeout_seconds=remaining_timeout,
                    container_name=run_container,
                )

                elapsed_time = round(time.perf_counter() - start_time, 3)

                if is_docker_unavailable(run_result):
                    return docker_unavailable_result()

                if run_result.returncode == 125:
                    diagnostic = (
                        run_result.stderr
                        or run_result.stdout
                        or f"Docker execution failed with exit code {run_result.returncode}"
                    )
                    diagnostic_truncated = (
                        run_result.stderr_truncated
                        if run_result.stderr
                        else run_result.stdout_truncated
                    )
                    return _internal_error_result(
                        _truncate_output(diagnostic, byte_truncated=diagnostic_truncated)
                    )

                return {
                    "status": "accepted" if run_result.returncode == 0 else "runtime_error",
                    "stdout": _truncate_output(
                        run_result.stdout,
                        byte_truncated=run_result.stdout_truncated,
                    ),
                    "stderr": _truncate_output(
                        run_result.stderr,
                        byte_truncated=run_result.stderr_truncated,
                    ),
                    "compile_output": "",
                    "time": elapsed_time,
                    "memory": None,
                }

            except subprocess.TimeoutExpired:
                return {
                    "status": "time_limit_exceeded",
                    "stdout": "",
                    "stderr": "Execution time limit exceeded",
                    "compile_output": "",
                    "time": float(timeout_seconds),
                    "memory": None,
                }

            except FileNotFoundError:
                return docker_unavailable_result()

            except Exception:
                logger.exception("Unexpected error during compiled sandbox execution")
                return _internal_error_result("Unexpected execution service error.")
    finally:
        _execution_semaphore.release()


def execute_c(source_code, stdin=""):
    return _execute_compiled(
        source_code=source_code,
        stdin=stdin,
        source_filename="main.c",
        image="gcc:14",
        memory="256m",
        compile_command=["gcc", "main.c", "-O2", "-o", "main"],
        run_command=["sh", "-c", "./main"],
        timeout_seconds=5,
    )


def execute_cpp(source_code, stdin=""):
    return _execute_compiled(
        source_code=source_code,
        stdin=stdin,
        source_filename="main.cpp",
        image="gcc:14",
        memory="256m",
        compile_command=["g++", "main.cpp", "-O2", "-o", "main"],
        run_command=["sh", "-c", "./main"],
        timeout_seconds=5,
    )


def execute_java(source_code, stdin=""):
    return _execute_compiled(
        source_code=source_code,
        stdin=stdin,
        source_filename="Main.java",
        image="eclipse-temurin:21-jdk",
        memory="512m",
        compile_command=["javac", "Main.java"],
        run_command=["java", "Main"],
        timeout_seconds=8,
    )
