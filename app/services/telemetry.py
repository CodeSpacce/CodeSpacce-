"""Structured execution logging, cgroup peak memory sampling, and observability metrics (4.I)."""

from collections import deque
from dataclasses import dataclass, field
import json
import logging
import os
import threading
import time
from typing import Any, Optional

logger = logging.getLogger("codespacce.compiler.telemetry")

_SENSITIVE_FRAGMENTS = ("/", "\\", "unix://", "docker.sock", "compiler-")


def _sanitize_summary(text: str, *, max_len: int = 160) -> str:
    raw = (text or "").strip().splitlines()[0] if (text or "").strip() else ""
    if not raw:
        return ""
    lowered = raw.lower()
    if any(tok in lowered for tok in _SENSITIVE_FRAGMENTS):
        return "Execution infrastructure error"
    return raw[:max_len]


@dataclass
class TelemetryStore:
    """Thread-safe execution metrics, latency aggregates, and sanitized failure history."""

    started_at: float = field(default_factory=time.time)
    _lock: threading.Lock = field(default_factory=threading.Lock)
    total_executions: int = 0
    by_status: dict[str, int] = field(default_factory=dict)
    by_language: dict[str, dict[str, Any]] = field(default_factory=dict)
    recent_failures: deque[dict[str, Any]] = field(default_factory=lambda: deque(maxlen=50))

    def record_execution(
        self,
        *,
        exec_id: str,
        language: str,
        mode: str,
        status: str,
        duration_seconds: Optional[float],
        memory_kb: Optional[int],
        error_summary: str = "",
    ) -> None:
        now = time.time()
        dur = float(duration_seconds) if isinstance(duration_seconds, (int, float)) else 0.0

        with self._lock:
            self.total_executions += 1
            self.by_status[status] = self.by_status.get(status, 0) + 1

            lang_stats = self.by_language.setdefault(
                language,
                {
                    "executions": 0,
                    "failures": 0,
                    "total_duration_seconds": 0.0,
                    "max_memory_kb": None,
                },
            )
            lang_stats["executions"] += 1
            lang_stats["total_duration_seconds"] = round(
                lang_stats["total_duration_seconds"] + dur, 6
            )
            if status != "accepted":
                lang_stats["failures"] += 1
            if isinstance(memory_kb, int) and memory_kb >= 0:
                prev_mem = lang_stats["max_memory_kb"]
                lang_stats["max_memory_kb"] = (
                    memory_kb if prev_mem is None else max(prev_mem, memory_kb)
                )

            if status in ("time_limit_exceeded", "docker_unavailable", "internal_error"):
                self.recent_failures.appendleft(
                    {
                        "timestamp": round(now, 3),
                        "exec_id": exec_id,
                        "language": language,
                        "mode": mode,
                        "status": status,
                        "duration_seconds": duration_seconds,
                        "summary": _sanitize_summary(error_summary) or status,
                    }
                )

        event = {
            "event": "compiler_execution",
            "exec_id": exec_id,
            "language": language,
            "mode": mode,
            "status": status,
            "duration_seconds": duration_seconds,
            "memory_kb": memory_kb,
        }
        logger.info("%s", json.dumps(event, sort_keys=True))

    def snapshot(self, *, queue_stats: Optional[dict[str, Any]] = None) -> dict[str, Any]:
        with self._lock:
            lang_copy: dict[str, dict[str, Any]] = {}
            for lang, data in self.by_language.items():
                count = data["executions"] or 1
                lang_copy[lang] = {
                    **data,
                    "avg_duration_seconds": round(data["total_duration_seconds"] / count, 4),
                }
            return {
                "uptime_seconds": round(max(0.0, time.time() - self.started_at), 2),
                "total_executions": self.total_executions,
                "by_status": dict(self.by_status),
                "by_language": lang_copy,
                "recent_failures": list(self.recent_failures),
                "queue": queue_stats or {},
            }

    def prometheus_text(self, *, queue_stats: Optional[dict[str, Any]] = None) -> str:
        snap = self.snapshot(queue_stats=queue_stats)
        lines = [
            "# HELP compiler_executions_total Total compiler executions processed.",
            "# TYPE compiler_executions_total counter",
            f"compiler_executions_total {snap['total_executions']}",
            "# HELP compiler_executions_by_status_total Compiler executions grouped by status.",
            "# TYPE compiler_executions_by_status_total counter",
        ]
        for status_name, cnt in sorted(snap["by_status"].items()):
            lines.append(f'compiler_executions_by_status_total{{status="{status_name}"}} {cnt}')
        lines.extend(
            [
                "# HELP compiler_executions_by_language_total Compiler executions grouped by language.",
                "# TYPE compiler_executions_by_language_total counter",
            ]
        )
        for lang_name, lang_data in sorted(snap["by_language"].items()):
            lines.append(
                f'compiler_executions_by_language_total{{language="{lang_name}"}} {lang_data["executions"]}'
            )
        if queue_stats:
            lines.extend(
                [
                    "# HELP compiler_queue_active Active executions holding semaphore slots.",
                    "# TYPE compiler_queue_active gauge",
                    f"compiler_queue_active {int(queue_stats.get('active_executions', 0))}",
                    "# HELP compiler_queue_pending Pending async queue jobs.",
                    "# TYPE compiler_queue_pending gauge",
                    f"compiler_queue_pending {int(queue_stats.get('queued_jobs', 0))}",
                ]
            )
        return "\n".join(lines) + "\n"

    def reset_for_tests(self) -> None:
        with self._lock:
            self.total_executions = 0
            self.by_status.clear()
            self.by_language.clear()
            self.recent_failures.clear()


TELEMETRY = TelemetryStore()


def read_cgroup_memory_peak_bytes(container_id: str) -> Optional[int]:
    """Read host kernel cgroup peak memory usage for a running container if exposed."""
    cid = (container_id or "").strip()
    if not cid:
        return None
    candidates = (
        f"/sys/fs/cgroup/system.slice/docker-{cid}.scope/memory.peak",
        f"/sys/fs/cgroup/docker/{cid}/memory.peak",
        f"/sys/fs/cgroup/system.slice/docker-{cid}.scope/memory.current",
        f"/sys/fs/cgroup/docker/{cid}/memory.current",
        f"/sys/fs/cgroup/memory/docker/{cid}/memory.max_usage_in_bytes",
    )
    for path in candidates:
        try:
            with open(path, "r", encoding="utf-8") as fh:
                val = int(fh.read().strip())
            if val >= 0:
                return val
        except (OSError, ValueError):
            continue
    return None


def start_cgroup_memory_sampler(cidfile_path: str):
    """Start a lightweight sampler polling cidfile + host cgroup memory.peak cleanly."""
    stop_event = threading.Event()
    state: dict[str, Optional[int]] = {"peak_bytes": None}

    def _poll() -> None:
        cached_cid = ""
        while not stop_event.is_set():
            if not cached_cid:
                try:
                    if os.path.exists(cidfile_path):
                        with open(cidfile_path, "r", encoding="utf-8") as fh:
                            cached_cid = fh.read().strip()
                except OSError:
                    pass
            if cached_cid:
                sample = read_cgroup_memory_peak_bytes(cached_cid)
                if sample is not None:
                    prev = state["peak_bytes"]
                    state["peak_bytes"] = sample if prev is None else max(prev, sample)
            stop_event.wait(0.015)
        if cached_cid:
            sample = read_cgroup_memory_peak_bytes(cached_cid)
            if sample is not None:
                prev = state["peak_bytes"]
                state["peak_bytes"] = sample if prev is None else max(prev, sample)

    thread = threading.Thread(target=_poll, daemon=True)
    thread.start()
    return stop_event, state, thread
