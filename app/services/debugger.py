"""Sandboxed scripted breakpoint/trace debugging MVP (4.H).

Provides safe, non-interactive line-breakpoint variable inspection for Python
inside the exact read-only, network-disabled Docker sandbox without opening
persistent debug ports or interactive TTY sessions.
"""

import json
import logging
import os
import subprocess
import tempfile
import time
import uuid

from app.services.executor import (
    EXECUTION_QUEUE_TIMEOUT_SECONDS,
    _build_docker_command,
    _docker_invocation_error_result,
    _execution_semaphore,
    _internal_error_result,
    _is_docker_invocation_failure,
    _managed_workspace,
    _readonly_workspace_enabled,
    _remove_workspace_tree,
    _run_bounded_docker,
    _truncate_output,
    docker_unavailable_result,
)
from app.services.languages import LANGUAGE_REGISTRY, normalize_language
from app.services.orphan_recovery import build_managed_labels, track_active_execution
from app.services.telemetry import TELEMETRY

logger = logging.getLogger(__name__)

_PYTHON_DEBUG_DRIVER = """
import bdb, json, os, sys

MARKER = os.environ["CS_DBG_MARKER"]
BPS = {int(x) for x in json.loads(os.environ.get("CS_DBG_BPS", "[]"))}
MAX_EVENTS = int(os.environ.get("CS_DBG_MAX", "50"))
TARGET = "/workspace/main.py"

class Tracer(bdb.Bdb):
    def __init__(self):
        super().__init__()
        self.events = []
        self.step = 0
        self.target_norm = os.path.normcase(os.path.abspath(TARGET))

    def _safe_locals(self, frame):
        out = {}
        for k, v in list(frame.f_locals.items())[:16]:
            if str(k).startswith("__"):
                continue
            try:
                out[str(k)] = repr(v)[:120]
            except Exception:
                out[str(k)] = "<unrepresentable>"
        return out

    def user_line(self, frame):
        if len(self.events) >= MAX_EVENTS:
            self.set_quit()
            return
        fn = os.path.normcase(os.path.abspath(frame.f_code.co_filename))
        if fn != self.target_norm:
            return
        ln = frame.f_lineno
        if not BPS or ln in BPS:
            self.step += 1
            self.events.append({
                "step": self.step,
                "event": "breakpoint" if ln in BPS else "line",
                "line": ln,
                "function": frame.f_code.co_name,
                "locals": self._safe_locals(frame),
            })
            if len(self.events) >= MAX_EVENTS:
                self.set_quit()

    def user_exception(self, frame, exc_info):
        if len(self.events) >= MAX_EVENTS:
            self.set_quit()
            return
        fn = os.path.normcase(os.path.abspath(frame.f_code.co_filename))
        if fn != self.target_norm:
            return
        self.step += 1
        self.events.append({
            "step": self.step,
            "event": "exception",
            "line": frame.f_lineno,
            "function": frame.f_code.co_name,
            "locals": self._safe_locals(frame),
        })
        if len(self.events) >= MAX_EVENTS:
            self.set_quit()

class _BoundedStderr:
    def __init__(self, wrapped, max_bytes):
        self._wrapped = wrapped
        self._max_bytes = max_bytes
        self._written = 0
        self._truncated = False

    def write(self, data):
        if not data:
            return 0
        raw = data if isinstance(data, str) else str(data)
        encoded = raw.encode("utf-8", errors="replace")
        remaining = self._max_bytes - self._written
        if remaining <= 0:
            if not self._truncated:
                self._wrapped.write("\\n...[stderr truncated for trace]\\n")
                self._truncated = True
            return len(raw)
        if len(encoded) > remaining:
            clipped = encoded[:remaining].decode("utf-8", errors="ignore")
            self._wrapped.write(clipped)
            self._written = self._max_bytes
            if not self._truncated:
                self._wrapped.write("\\n...[stderr truncated for trace]\\n")
                self._truncated = True
            return len(raw)
        self._wrapped.write(raw)
        self._written += len(encoded)
        return len(raw)

    def flush(self):
        self._wrapped.flush()

    def isatty(self):
        return False

    def __getattr__(self, name):
        return getattr(self._wrapped, name)

tracer = Tracer()
with open(TARGET, "r", encoding="utf-8") as fh:
    src = fh.read()
code_obj = compile(src, TARGET, "exec")
g = {"__name__": "__main__", "__file__": TARGET}
_orig_stderr = sys.stderr
sys.stderr = _BoundedStderr(_orig_stderr, 512 * 1024)
try:
    tracer.run(code_obj, g, g)
finally:
    sys.stderr = _orig_stderr
    _orig_stderr.write("\\n" + MARKER + json.dumps(tracer.events) + MARKER + "\\n")
    _orig_stderr.flush()
""".strip()


def _extract_debug_events(stderr_text: str, marker: str) -> tuple[str, list[dict]]:
    start = stderr_text.find(marker)
    if start == -1:
        return stderr_text, []
    end = stderr_text.find(marker, start + len(marker))
    if end == -1:
        return stderr_text[:start].rstrip(), []
    payload = stderr_text[start + len(marker) : end]
    cleaned_stderr = (stderr_text[:start] + stderr_text[end + len(marker) :]).strip()
    try:
        events = json.loads(payload)
        if isinstance(events, list):
            return cleaned_stderr, events
    except json.JSONDecodeError:
        pass
    return cleaned_stderr, []


def debug_python_trace(
    source_code: str,
    breakpoints: list[int],
    stdin: str = "",
    *,
    max_events: int = 50,
) -> dict:
    """Execute Python script with bdb line-breakpoint tracing inside isolated Docker sandbox."""
    spec = LANGUAGE_REGISTRY["python"]
    execution_id = str(uuid.uuid4())
    if not _execution_semaphore.acquire(timeout=EXECUTION_QUEUE_TIMEOUT_SECONDS):
        return {
            "status": "internal_error",
            "stdout": "",
            "stderr": "Compiler service is busy. Please try again later.",
            "events": [],
            "time": None,
            "memory": None,
        }

    try:
        container_name = f"compiler-{execution_id}-dbg"
        marker = f"__CS_DBG_{uuid.uuid4().hex}__"
        try:
            with _managed_workspace() as ws:
                workdir = ws.path
                workspace_id = os.path.basename(workdir)
                meta_dir = tempfile.mkdtemp(prefix="cidmeta_")
                cidfile_path = os.path.join(meta_dir, "cid")
                try:
                    with track_active_execution(execution_id, workspace_id):
                        with open(os.path.join(workdir, spec.source_filename), "w", encoding="utf-8") as fh:
                            fh.write(source_code)

                        env_vars = (
                            ("CS_DBG_MARKER", marker),
                            ("CS_DBG_BPS", json.dumps(breakpoints)),
                            ("CS_DBG_MAX", str(max_events)),
                        )
                        command = _build_docker_command(
                            container_name,
                            spec.memory_limit,
                            workdir,
                            spec.docker_image,
                            ["python", "-c", _PYTHON_DEBUG_DRIVER],
                            tmpfs_spec=spec.tmpfs_spec,
                            env_vars=env_vars,
                            readonly_workspace=_readonly_workspace_enabled(),
                            labels=build_managed_labels(execution_id, workspace_id),
                            cidfile_path=cidfile_path,
                        )
                        start = time.perf_counter()
                        try:
                            res = _run_bounded_docker(
                                command,
                                input_text=stdin,
                                timeout_seconds=spec.timeout_seconds,
                                container_name=container_name,
                                workspace_state=ws,
                                cidfile_path=cidfile_path,
                            )
                            elapsed = round(time.perf_counter() - start, 3)
                            if _is_docker_invocation_failure(res):
                                err = _docker_invocation_error_result(res, spec.display_name, stage="debug")
                                TELEMETRY.record_execution(
                                    exec_id=execution_id,
                                    language="python",
                                    mode="debug",
                                    status=err["status"],
                                    duration_seconds=None,
                                    memory_kb=None,
                                    error_summary=err["stderr"],
                                )
                                return {**err, "events": []}

                            cleaned_stderr, events = _extract_debug_events(res.stderr, marker)
                            status_val = "accepted" if res.returncode == 0 else "runtime_error"
                            TELEMETRY.record_execution(
                                exec_id=execution_id,
                                language="python",
                                mode="debug",
                                status=status_val,
                                duration_seconds=elapsed,
                                memory_kb=res.peak_memory_kb,
                                error_summary=cleaned_stderr,
                            )
                            return {
                                "status": status_val,
                                "stdout": _truncate_output(res.stdout, byte_truncated=res.stdout_truncated),
                                "stderr": _truncate_output(cleaned_stderr, byte_truncated=res.stderr_truncated),
                                "events": events,
                                "time": elapsed,
                                "memory": res.peak_memory_kb,
                            }
                        except subprocess.TimeoutExpired:
                            TELEMETRY.record_execution(
                                exec_id=execution_id,
                                language="python",
                                mode="debug",
                                status="time_limit_exceeded",
                                duration_seconds=float(spec.timeout_seconds),
                                memory_kb=None,
                                error_summary="Execution time limit exceeded",
                            )
                            return {
                                "status": "time_limit_exceeded",
                                "stdout": "",
                                "stderr": "Execution time limit exceeded",
                                "events": [],
                                "time": float(spec.timeout_seconds),
                                "memory": None,
                            }
                        except FileNotFoundError:
                            unavail = docker_unavailable_result()
                            TELEMETRY.record_execution(
                                exec_id=execution_id,
                                language="python",
                                mode="debug",
                                status=unavail["status"],
                                duration_seconds=None,
                                memory_kb=None,
                                error_summary=unavail["stderr"],
                            )
                            return {**unavail, "events": []}
                finally:
                    try:
                        _remove_workspace_tree(meta_dir)
                    except OSError:
                        pass
        except Exception:
            logger.exception("Unexpected error during Python debug session")
            err = _internal_error_result("Unexpected debug service error.")
            TELEMETRY.record_execution(
                exec_id=execution_id,
                language="python",
                mode="debug",
                status=err["status"],
                duration_seconds=None,
                memory_kb=None,
                error_summary=err["stderr"],
            )
            return {**err, "events": []}
    finally:
        _execution_semaphore.release()


def supports_sandbox_debug(language: str) -> bool:
    return normalize_language(language) == "python"
