from contextlib import contextmanager
from dataclasses import dataclass
import logging
import os
import shutil
import signal
import stat
import subprocess
import tempfile
import threading
import time
import uuid

from app.services.languages import LANGUAGE_REGISTRY
from app.services.orphan_recovery import build_managed_labels, track_active_execution
from app.services.project_workspace import (
    BUILD_DIR_NAME,
    ValidatedProject,
    build_project_commands,
    materialize_project_workspace,
)
from app.services.telemetry import TELEMETRY, start_cgroup_memory_sampler

logger = logging.getLogger(__name__)

MAX_CONCURRENT_EXECUTIONS = 4
EXECUTION_QUEUE_TIMEOUT_SECONDS = 30
MAX_OUTPUT_CHARS = 262_144
MAX_OUTPUT_BYTES = 1_048_576
MAX_COMPILE_BUILD_BYTES = 32 * 1024 * 1024
MAX_COMPILE_BUILD_FILES = 256
READ_CHUNK_BYTES = 16 * 1024
_POST_TIMEOUT_JOIN_SECONDS = 2.0
_CLEANUP_BUDGET_SECONDS = 3.0
_CLI_GRACEFUL_EXIT_SECONDS = 0.5
_CONTAINER_REMOVE_POLL_SECONDS = 0.05

_execution_semaphore = threading.BoundedSemaphore(MAX_CONCURRENT_EXECUTIONS)


def _readonly_workspace_enabled() -> bool:
    return os.environ.get("COMPILER_READONLY_WORKSPACE", "true").strip().lower() in {
        "1",
        "true",
        "yes",
    }


def _parse_positive_id(raw_value: str | None, *, default: int = 65534) -> int:
    if not raw_value or not raw_value.strip().isdigit():
        return default
    parsed = int(raw_value.strip())
    return parsed if parsed > 0 else default


def _resolve_sandbox_user() -> str | None:
    if not (hasattr(os, "getuid") and hasattr(os, "getgid")):
        return None
    uid = os.getuid()
    gid = os.getgid()
    if uid <= 0:
        uid = _parse_positive_id(os.environ.get("COMPILER_SANDBOX_UID"), default=65534)
    if gid <= 0:
        gid = _parse_positive_id(os.environ.get("COMPILER_SANDBOX_GID"), default=65534)
    return f"{uid}:{gid}"


def _validate_build_artifacts(build_dir: str) -> None:
    """Enforce hard byte, file-count, and non-symlink limits on compiled artifacts."""
    total_bytes = 0
    total_files = 0
    stack = [build_dir]
    while stack:
        current = stack.pop()
        with os.scandir(current) as it:
            for entry in it:
                if entry.is_symlink():
                    raise ValueError("Symlinks are not permitted inside build artifacts")
                if entry.is_dir(follow_symlinks=False):
                    total_files += 1
                    if total_files > MAX_COMPILE_BUILD_FILES:
                        raise ValueError("Compiled artifact entry count exceeded quota")
                    stack.append(entry.path)
                else:
                    st = entry.stat(follow_symlinks=False)
                    total_files += 1
                    total_bytes += st.st_size
                    if total_files > MAX_COMPILE_BUILD_FILES:
                        raise ValueError("Compiled artifact entry count exceeded quota")
                    if total_bytes > MAX_COMPILE_BUILD_BYTES:
                        raise ValueError("Compiled artifact size exceeded quota")


@dataclass(frozen=True)
class _BoundedProcessResult:
    returncode: int
    stdout: str
    stderr: str
    stdout_truncated: bool = False
    stderr_truncated: bool = False
    stdout_bytes_observed: int = 0
    stderr_bytes_observed: int = 0
    peak_memory_kb: int | None = None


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
        return bool(_ensure_container_removed(container_name, deadline=cleanup_deadline))
    return True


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


def _restore_owner_permissions(path: str) -> None:
    """Restore owner permissions on workspace entries without following symlinks."""
    try:
        if os.path.islink(path):
            return
        mode = os.lstat(path).st_mode
        if stat.S_ISDIR(mode):
            os.chmod(path, 0o700)
        elif stat.S_ISREG(mode):
            os.chmod(path, 0o600)
    except FileNotFoundError:
        pass


def _remove_workspace_tree(path: str, *, _repeated: bool = False) -> None:
    """Remove a workspace directory tree using public stdlib APIs without following symlinks."""

    def _onexc(_func, failed_path: str, exc: BaseException) -> None:
        if isinstance(exc, FileNotFoundError):
            return
        if not isinstance(exc, PermissionError):
            raise exc
        if _repeated and failed_path == path:
            raise exc
        try:
            if failed_path != path:
                _restore_owner_permissions(os.path.dirname(failed_path))
            _restore_owner_permissions(failed_path)
            try:
                os.unlink(failed_path)
            except IsADirectoryError:
                _remove_workspace_tree(failed_path)
            except PermissionError:
                if os.path.islink(failed_path) or not stat.S_ISDIR(os.lstat(failed_path).st_mode):
                    raise
                _remove_workspace_tree(failed_path, _repeated=(failed_path == path))
        except FileNotFoundError:
            return

    shutil.rmtree(path, onexc=_onexc)


@dataclass
class _WorkspaceState:
    path: str
    build_path: str | None = None
    container_unconfirmed: bool = False


@contextmanager
def _managed_workspace(*, with_build_dir: bool = False):
    """Own a temporary workspace (and optional isolated build dir) via public stdlib APIs."""
    workspace_path = tempfile.mkdtemp(prefix="compiler_")
    build_path = tempfile.mkdtemp(prefix="compiler_build_") if with_build_dir else None
    state = _WorkspaceState(path=workspace_path, build_path=build_path)
    try:
        yield state
    finally:
        paths = [p for p in (state.path, state.build_path) if p]
        if state.container_unconfirmed:
            # Never chmod or delete a workspace while its container removal is unconfirmed.
            ids = ", ".join(os.path.basename(p) for p in paths)
            logger.warning(
                "Deferring compiler workspace cleanup (%s) because container removal was not confirmed",
                ids,
            )
        else:
            for target_path in paths:
                try:
                    _remove_workspace_tree(target_path)
                except OSError as exc:
                    logger.warning(
                        "Compiler workspace cleanup failed (%s)",
                        type(exc).__name__,
                    )


def _abort_and_cleanup(proc, container_name, threads):
    removed = _kill_process_and_container(proc, container_name)
    _join_worker_threads(threads, deadline=None)
    for thread, stream in zip(threads, (proc.stdout, proc.stderr, proc.stdin)):
        if thread is None or not thread.is_alive():
            _close_stream_quietly(stream)
    return removed


def _run_bounded_docker(
    command,
    *,
    input_text="",
    timeout_seconds=5.0,
    container_name=None,
    max_output_bytes=MAX_OUTPUT_BYTES,
    chunk_bytes=READ_CHUNK_BYTES,
    workspace_state=None,
    cidfile_path=None,
):
    """Run a child command via Popen with per-stream byte caps and monotonic deadlines."""
    deadline = time.monotonic() + float(timeout_seconds)
    stdin_bytes = input_text.encode("utf-8", errors="replace") if input_text else b""
    use_stdin_pipe = len(stdin_bytes) > 0

    mem_stop = None
    mem_state = {"peak_bytes": None}
    mem_thread = None
    if cidfile_path:
        mem_stop, mem_state, mem_thread = start_cgroup_memory_sampler(cidfile_path)

    try:
        proc = subprocess.Popen(
            command,
            stdin=subprocess.PIPE if use_stdin_pipe else subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            bufsize=0,
            start_new_session=True,
        )
    except BaseException:
        if mem_stop is not None:
            mem_stop.set()
        if mem_thread is not None:
            mem_thread.join(timeout=0.5)
        raise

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
        if mem_stop is not None:
            mem_stop.set()
        if mem_thread is not None:
            mem_thread.join(timeout=0.5)
        removed = _abort_and_cleanup(proc, container_name, threads)
        if workspace_state is not None and not removed:
            workspace_state.container_unconfirmed = True
        raise
    finally:
        if mem_stop is not None:
            mem_stop.set()
        if mem_thread is not None:
            mem_thread.join(timeout=0.5)

    if reader_errors:
        raise reader_errors[0]
    if writer_errors:
        raise writer_errors[0]

    stdout_text = bytes(stdout_buf).decode("utf-8", errors="replace")
    stderr_text = bytes(stderr_buf).decode("utf-8", errors="replace")
    peak_bytes = mem_state.get("peak_bytes")
    peak_kb = max(1, peak_bytes // 1024) if isinstance(peak_bytes, int) and peak_bytes > 0 else None

    return _BoundedProcessResult(
        returncode=returncode,
        stdout=stdout_text,
        stderr=stderr_text,
        stdout_truncated=stdout_state["truncated"],
        stderr_truncated=stderr_state["truncated"],
        stdout_bytes_observed=stdout_state["observed"],
        stderr_bytes_observed=stderr_state["observed"],
        peak_memory_kb=peak_kb,
    )


def is_image_not_found(result):
    error = (result.stderr or "").lower()
    return result.returncode == 125 and (
        "unable to find image" in error or "no such image" in error
    )


def _missing_image_result(language_label):
    return _internal_error_result(
        f"Runtime image for {language_label} is not installed locally."
    )


def _contains_sensitive_docker_details(text):
    lowered = text.lower()
    markers = ("/", "\\", "unix://", "docker.sock", "compiler-", "--mount", "--security-opt")
    return any(marker in lowered for marker in markers)


def _is_docker_invocation_failure(result) -> bool:
    """Distinguish Docker CLI/runtime invocation failures (125/126/127) from user script exits."""
    if result.returncode == 125:
        return True
    if result.returncode not in (126, 127):
        return False
    if is_docker_unavailable(result) or is_image_not_found(result):
        return True
    lowered = (result.stderr or result.stdout or "").lower()
    docker_invocation_markers = (
        "docker:",
        "docker invocation",
        "permission denied",
        "access denied",
        "executable file not found",
        "oci runtime",
        "runc:",
        "cannot execute",
        "not found in $path",
        "daemon",
    )
    return any(marker in lowered for marker in docker_invocation_markers)


def _docker_invocation_error_result(result, language_label, *, stage="execution"):
    """Classify and sanitize Docker CLI/runtime invocation failures (125/126/127)."""
    if is_docker_unavailable(result):
        return docker_unavailable_result()

    if is_image_not_found(result):
        return _missing_image_result(language_label)

    raw = (result.stderr or result.stdout or "").strip()
    lowered = raw.lower()

    if "permission denied" in lowered or "access denied" in lowered:
        if _contains_sensitive_docker_details(raw):
            return _internal_error_result(
                "Docker execution failed due to a daemon permission error."
            )
        return _internal_error_result(
            _truncate_output(raw, byte_truncated=bool(result.stderr_truncated))
        )

    config_markers = (
        "unknown flag",
        "invalid reference format",
        "invalid mount",
        "invalid mode",
        "flag needs an argument",
        "oci runtime",
        "cannot start container",
    )
    if result.returncode == 125 and any(marker in lowered for marker in config_markers):
        return _internal_error_result("Invalid Docker execution configuration.")

    if not raw or _contains_sensitive_docker_details(raw):
        return _internal_error_result(f"Docker {stage} invocation failed.")

    diagnostic_truncated = (
        result.stderr_truncated if result.stderr else result.stdout_truncated
    )
    return _internal_error_result(
        _truncate_output(raw, byte_truncated=diagnostic_truncated)
    )


def _execute_interpreted_spec(
    spec,
    source_code="",
    stdin="",
    *,
    project=None,
    execute_command_override=None,
    extra_env_vars=(),
):
    exec_mode = "multi_file" if project is not None else "single_file"
    execution_id = str(uuid.uuid4())
    if not _execution_semaphore.acquire(timeout=EXECUTION_QUEUE_TIMEOUT_SECONDS):
        res = _internal_error_result("Compiler service is busy. Please try again later.")
        TELEMETRY.record_execution(
            exec_id=execution_id,
            language=spec.language_id,
            mode=exec_mode,
            status=res["status"],
            duration_seconds=None,
            memory_kb=None,
            error_summary=res["stderr"],
        )
        return res

    try:
        container_name = f"compiler-{execution_id}"

        with _managed_workspace() as ws:
            workdir = ws.path
            workspace_id = os.path.basename(workdir)
            meta_dir = tempfile.mkdtemp(prefix="cidmeta_")
            cidfile_path = os.path.join(meta_dir, "cid")
            try:
                with track_active_execution(execution_id, workspace_id):
                    try:
                        if project is not None:
                            materialize_project_workspace(workdir, project, create_build_dir=False)
                        else:
                            source_path = os.path.join(workdir, spec.source_filename)
                            with open(source_path, "w", encoding="utf-8") as file:
                                file.write(source_code)
                    except Exception:
                        logger.exception("Unexpected error during %s workspace materialization", spec.display_name)
                        res = _internal_error_result("Unexpected execution service error.")
                        TELEMETRY.record_execution(
                            exec_id=execution_id,
                            language=spec.language_id,
                            mode=exec_mode,
                            status=res["status"],
                            duration_seconds=None,
                            memory_kb=None,
                            error_summary=res["stderr"],
                        )
                        return res

                    run_cmd = (
                        list(execute_command_override)
                        if execute_command_override is not None
                        else list(spec.execute_command)
                    )
                    env_vars = (*spec.env_vars, *extra_env_vars)

                    command = _build_docker_command(
                        container_name,
                        spec.memory_limit,
                        workdir,
                        spec.docker_image,
                        run_cmd,
                        tmpfs_spec=spec.tmpfs_spec,
                        env_vars=env_vars,
                        readonly_workspace=_readonly_workspace_enabled(),
                        labels=build_managed_labels(execution_id, workspace_id),
                        cidfile_path=cidfile_path,
                    )

                    start_time = time.perf_counter()

                    try:
                        result = _run_bounded_docker(
                            command,
                            input_text=stdin,
                            timeout_seconds=spec.timeout_seconds,
                            container_name=container_name,
                            workspace_state=ws,
                            cidfile_path=cidfile_path,
                        )

                        elapsed_time = round(time.perf_counter() - start_time, 3)

                        if _is_docker_invocation_failure(result):
                            res = _docker_invocation_error_result(
                                result, spec.display_name, stage="execution"
                            )
                            TELEMETRY.record_execution(
                                exec_id=execution_id,
                                language=spec.language_id,
                                mode=exec_mode,
                                status=res["status"],
                                duration_seconds=None,
                                memory_kb=None,
                                error_summary=res["stderr"],
                            )
                            return res

                        res = {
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
                            "memory": result.peak_memory_kb,
                        }
                        TELEMETRY.record_execution(
                            exec_id=execution_id,
                            language=spec.language_id,
                            mode=exec_mode,
                            status=res["status"],
                            duration_seconds=elapsed_time,
                            memory_kb=res["memory"],
                            error_summary=res["stderr"],
                        )
                        return res

                    except subprocess.TimeoutExpired:
                        res = {
                            "status": "time_limit_exceeded",
                            "stdout": "",
                            "stderr": "Execution time limit exceeded",
                            "compile_output": "",
                            "time": float(spec.timeout_seconds),
                            "memory": None,
                        }
                        TELEMETRY.record_execution(
                            exec_id=execution_id,
                            language=spec.language_id,
                            mode=exec_mode,
                            status=res["status"],
                            duration_seconds=float(spec.timeout_seconds),
                            memory_kb=None,
                            error_summary=res["stderr"],
                        )
                        return res

                    except FileNotFoundError:
                        res = docker_unavailable_result()
                        TELEMETRY.record_execution(
                            exec_id=execution_id,
                            language=spec.language_id,
                            mode=exec_mode,
                            status=res["status"],
                            duration_seconds=None,
                            memory_kb=None,
                            error_summary=res["stderr"],
                        )
                        return res

                    except Exception:
                        logger.exception("Unexpected error during %s sandbox execution", spec.display_name)
                        res = _internal_error_result("Unexpected execution service error.")
                        TELEMETRY.record_execution(
                            exec_id=execution_id,
                            language=spec.language_id,
                            mode=exec_mode,
                            status=res["status"],
                            duration_seconds=None,
                            memory_kb=None,
                            error_summary=res["stderr"],
                        )
                        return res
            finally:
                try:
                    _remove_workspace_tree(meta_dir)
                except OSError:
                    pass
    finally:
        _execution_semaphore.release()


def execute_python(source_code, stdin=""):
    return _execute_interpreted_spec(LANGUAGE_REGISTRY["python"], source_code, stdin)


def _build_docker_command(
    container_name,
    memory,
    workdir,
    image,
    command,
    *,
    tmpfs_spec="/tmp:rw,nosuid,nodev,size=64m",
    env_vars=(),
    readonly_workspace=False,
    build_dir=None,
    readonly_build_dir=False,
    labels=(),
    cidfile_path=None,
):
    env_flags = []
    for key, value in env_vars:
        env_flags.extend(["-e", f"{key}={value}"])

    label_flags = []
    for key, value in labels:
        label_flags.extend(["--label", f"{key}={value}"])

    mount_src_spec = f"type=bind,src={workdir},dst=/workspace"
    if readonly_workspace:
        mount_src_spec = f"{mount_src_spec},readonly"

    docker_cmd = [
        "docker", "run", "--rm", "--pull", "never", "-i",
        "--log-driver", "none",
        "--name", container_name,
        "--network", "none",
        "--memory", memory,
        "--memory-swap", memory,
        "--cpus", "1",
        "--pids-limit", "64",
        "--read-only",
        "--tmpfs", tmpfs_spec,
        "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges",
    ]
    sandbox_user = _resolve_sandbox_user()
    if sandbox_user is not None:
        docker_cmd.extend(["--user", sandbox_user])
    if cidfile_path:
        docker_cmd.extend(["--cidfile", cidfile_path])
    docker_cmd.extend(label_flags)
    docker_cmd.extend(["--mount", mount_src_spec])
    if build_dir:
        build_spec = f"type=bind,src={build_dir},dst=/workspace/{BUILD_DIR_NAME}"
        if readonly_build_dir:
            build_spec = f"{build_spec},readonly"
        docker_cmd.extend(["--mount", build_spec])
    docker_cmd.extend([
        "--workdir", "/workspace",
        *env_flags,
        image,
        *command,
    ])
    return docker_cmd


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
    *,
    tmpfs_spec="/tmp:rw,nosuid,nodev,size=64m",
    env_vars=(),
    language_label="Compiled",
    project=None,
    create_build_dir=False,
):
    exec_mode = "multi_file" if project is not None else "single_file"
    lang_key = project.language_id if project is not None else language_label.lower().replace("+", "p")
    execution_id = str(uuid.uuid4())
    if not _execution_semaphore.acquire(timeout=EXECUTION_QUEUE_TIMEOUT_SECONDS):
        res = _internal_error_result("Compiler service is busy. Please try again later.")
        TELEMETRY.record_execution(
            exec_id=execution_id,
            language=lang_key,
            mode=exec_mode,
            status=res["status"],
            duration_seconds=None,
            memory_kb=None,
            error_summary=res["stderr"],
        )
        return res

    try:
        compile_container = f"compiler-{execution_id}-compile"
        run_container = f"compiler-{execution_id}-run"

        with _managed_workspace(with_build_dir=True) as ws:
            workdir = ws.path
            build_dir = ws.build_path
            workspace_id = os.path.basename(workdir)
            meta_dir = tempfile.mkdtemp(prefix="cidmeta_")
            compile_cidfile = os.path.join(meta_dir, "compile.cid")
            run_cidfile = os.path.join(meta_dir, "run.cid")
            try:
                with track_active_execution(execution_id, workspace_id):
                    try:
                        if project is not None:
                            materialize_project_workspace(
                                workdir,
                                project,
                                create_build_dir=True,
                            )
                        else:
                            source_path = os.path.join(workdir, source_filename)
                            with open(source_path, "w", encoding="utf-8") as file:
                                file.write(source_code)
                            os.mkdir(os.path.join(workdir, BUILD_DIR_NAME), 0o700)
                    except Exception:
                        logger.exception("Unexpected error during %s workspace materialization", language_label)
                        res = _internal_error_result("Unexpected execution service error.")
                        TELEMETRY.record_execution(
                            exec_id=execution_id,
                            language=lang_key,
                            mode=exec_mode,
                            status=res["status"],
                            duration_seconds=None,
                            memory_kb=None,
                            error_summary=res["stderr"],
                        )
                        return res

                    readonly_src = _readonly_workspace_enabled()
                    labels = build_managed_labels(execution_id, workspace_id)

                    compile_docker_command = _build_docker_command(
                        compile_container,
                        memory,
                        workdir,
                        image,
                        compile_command,
                        tmpfs_spec=tmpfs_spec,
                        env_vars=env_vars,
                        readonly_workspace=readonly_src,
                        build_dir=build_dir,
                        readonly_build_dir=False,
                        labels=labels,
                        cidfile_path=compile_cidfile,
                    )
                    run_docker_command = _build_docker_command(
                        run_container,
                        memory,
                        workdir,
                        image,
                        run_command,
                        tmpfs_spec=tmpfs_spec,
                        env_vars=env_vars,
                        readonly_workspace=readonly_src,
                        build_dir=build_dir,
                        readonly_build_dir=readonly_src,
                        labels=labels,
                        cidfile_path=run_cidfile,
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
                            workspace_state=ws,
                            cidfile_path=compile_cidfile,
                        )

                        if compile_result.returncode in (125, 126, 127):
                            res = _docker_invocation_error_result(
                                compile_result, language_label, stage="compilation"
                            )
                            TELEMETRY.record_execution(
                                exec_id=execution_id,
                                language=lang_key,
                                mode=exec_mode,
                                status=res["status"],
                                duration_seconds=None,
                                memory_kb=None,
                                error_summary=res["stderr"],
                            )
                            return res

                        if compile_result.returncode != 0:
                            elapsed_time = round(time.perf_counter() - start_time, 3)
                            res = {
                                "status": "compilation_error",
                                "stdout": "",
                                "stderr": "",
                                "compile_output": _combine_compile_output(compile_result),
                                "time": elapsed_time,
                                "memory": compile_result.peak_memory_kb,
                            }
                            TELEMETRY.record_execution(
                                exec_id=execution_id,
                                language=lang_key,
                                mode=exec_mode,
                                status=res["status"],
                                duration_seconds=elapsed_time,
                                memory_kb=res["memory"],
                                error_summary=res["compile_output"],
                            )
                            return res

                        if build_dir:
                            try:
                                _validate_build_artifacts(build_dir)
                            except ValueError as exc:
                                res = _internal_error_result(str(exc))
                                TELEMETRY.record_execution(
                                    exec_id=execution_id,
                                    language=lang_key,
                                    mode=exec_mode,
                                    status=res["status"],
                                    duration_seconds=None,
                                    memory_kb=None,
                                    error_summary=res["stderr"],
                                )
                                return res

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
                            workspace_state=ws,
                            cidfile_path=run_cidfile,
                        )

                        elapsed_time = round(time.perf_counter() - start_time, 3)

                        if run_result.returncode == 125:
                            res = _docker_invocation_error_result(
                                run_result, language_label, stage="execution"
                            )
                            TELEMETRY.record_execution(
                                exec_id=execution_id,
                                language=lang_key,
                                mode=exec_mode,
                                status=res["status"],
                                duration_seconds=None,
                                memory_kb=None,
                                error_summary=res["stderr"],
                            )
                            return res

                        res = {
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
                            "memory": run_result.peak_memory_kb,
                        }
                        TELEMETRY.record_execution(
                            exec_id=execution_id,
                            language=lang_key,
                            mode=exec_mode,
                            status=res["status"],
                            duration_seconds=elapsed_time,
                            memory_kb=res["memory"],
                            error_summary=res["stderr"],
                        )
                        return res

                    except subprocess.TimeoutExpired:
                        res = {
                            "status": "time_limit_exceeded",
                            "stdout": "",
                            "stderr": "Execution time limit exceeded",
                            "compile_output": "",
                            "time": float(timeout_seconds),
                            "memory": None,
                        }
                        TELEMETRY.record_execution(
                            exec_id=execution_id,
                            language=lang_key,
                            mode=exec_mode,
                            status=res["status"],
                            duration_seconds=float(timeout_seconds),
                            memory_kb=None,
                            error_summary=res["stderr"],
                        )
                        return res

                    except FileNotFoundError:
                        res = docker_unavailable_result()
                        TELEMETRY.record_execution(
                            exec_id=execution_id,
                            language=lang_key,
                            mode=exec_mode,
                            status=res["status"],
                            duration_seconds=None,
                            memory_kb=None,
                            error_summary=res["stderr"],
                        )
                        return res

                    except Exception:
                        logger.exception("Unexpected error during compiled sandbox execution")
                        res = _internal_error_result("Unexpected execution service error.")
                        TELEMETRY.record_execution(
                            exec_id=execution_id,
                            language=lang_key,
                            mode=exec_mode,
                            status=res["status"],
                            duration_seconds=None,
                            memory_kb=None,
                            error_summary=res["stderr"],
                        )
                        return res
            finally:
                try:
                    _remove_workspace_tree(meta_dir)
                except OSError:
                    pass
    finally:
        _execution_semaphore.release()


def _execute_compiled_spec(spec, source_code, stdin=""):
    return _execute_compiled(
        source_code=source_code,
        stdin=stdin,
        source_filename=spec.source_filename,
        image=spec.docker_image,
        memory=spec.memory_limit,
        compile_command=list(spec.compile_command),
        run_command=list(spec.execute_command),
        timeout_seconds=spec.timeout_seconds,
        tmpfs_spec=spec.tmpfs_spec,
        env_vars=spec.env_vars,
        language_label=spec.display_name,
    )


def execute_c(source_code, stdin=""):
    return _execute_compiled_spec(LANGUAGE_REGISTRY["c"], source_code, stdin)


def execute_cpp(source_code, stdin=""):
    return _execute_compiled_spec(LANGUAGE_REGISTRY["cpp"], source_code, stdin)


def execute_java(source_code, stdin=""):
    return _execute_compiled_spec(LANGUAGE_REGISTRY["java"], source_code, stdin)


def execute_javascript(source_code, stdin=""):
    return _execute_interpreted_spec(LANGUAGE_REGISTRY["javascript"], source_code, stdin)


def execute_php(source_code, stdin=""):
    return _execute_interpreted_spec(LANGUAGE_REGISTRY["php"], source_code, stdin)


def execute_ruby(source_code, stdin=""):
    return _execute_interpreted_spec(LANGUAGE_REGISTRY["ruby"], source_code, stdin)


def execute_go(source_code, stdin=""):
    return _execute_compiled_spec(LANGUAGE_REGISTRY["go"], source_code, stdin)


def execute_project(language: str, project: ValidatedProject, stdin: str = ""):
    """Execute a validated multi-file project inside the language's Docker sandbox."""
    spec = LANGUAGE_REGISTRY[language]
    compile_cmd, run_cmd, extra_env = build_project_commands(spec, project)

    if spec.runtime_type == "interpreted":
        return _execute_interpreted_spec(
            spec,
            stdin=stdin,
            project=project,
            execute_command_override=run_cmd,
            extra_env_vars=extra_env,
        )

    return _execute_compiled(
        source_code="",
        stdin=stdin,
        source_filename=project.entry_point,
        image=spec.docker_image,
        memory=spec.memory_limit,
        compile_command=list(compile_cmd),
        run_command=list(run_cmd),
        timeout_seconds=spec.timeout_seconds,
        tmpfs_spec=spec.tmpfs_spec,
        env_vars=(*spec.env_vars, *extra_env),
        language_label=spec.display_name,
        project=project,
        create_build_dir=True,
    )
