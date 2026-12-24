"""Bounded in-process execution job queue, batch runner, and worker health checks (4.D & 4.G)."""

from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
import os
import subprocess
import threading
import time
from typing import Any, Callable, Optional
import uuid

from app.services.executor import MAX_CONCURRENT_EXECUTIONS
from app.services.languages import get_operational_languages
from app.services.orphan_recovery import SERVICE_INSTANCE_ID, get_active_snapshot
from app.services.telemetry import TELEMETRY

DEFAULT_MAX_QUEUE_DEPTH = 32
DEFAULT_MAX_RETAINED_JOBS = 256


class QueueFullError(RuntimeError):
    """Raised when the execution queue reaches its bounded pending depth."""


@dataclass
class JobRecord:
    job_id: str
    language: str
    mode: str
    status: str
    created_at: float
    started_at: Optional[float] = None
    completed_at: Optional[float] = None
    error: Optional[str] = None
    result: Optional[dict[str, Any]] = None


class ExecutionJobQueue:
    """In-process bounded worker pool + job store cleanly abstracting queue execution."""

    def __init__(self, *, max_workers: int = MAX_CONCURRENT_EXECUTIONS) -> None:
        self._max_workers = max(1, int(max_workers))
        self._executor = ThreadPoolExecutor(
            max_workers=self._max_workers,
            thread_name_prefix="compiler-worker",
        )
        self._lock = threading.Lock()
        self._jobs: OrderedDict[str, JobRecord] = OrderedDict()

    @staticmethod
    def max_queue_depth() -> int:
        raw = os.getenv("COMPILER_MAX_QUEUE_DEPTH", "").strip()
        if not raw:
            return DEFAULT_MAX_QUEUE_DEPTH
        try:
            val = int(raw)
            return val if val >= 1 else DEFAULT_MAX_QUEUE_DEPTH
        except ValueError:
            return DEFAULT_MAX_QUEUE_DEPTH

    def _prune_old_jobs_locked(self) -> None:
        while len(self._jobs) > DEFAULT_MAX_RETAINED_JOBS:
            oldest_key = next(iter(self._jobs))
            if self._jobs[oldest_key].status in ("queued", "running"):
                break
            self._jobs.pop(oldest_key, None)

    def submit_async(
        self,
        dispatch_fn: Callable[[], dict[str, Any]],
        *,
        language: str,
        mode: str,
    ) -> JobRecord:
        now = time.time()
        with self._lock:
            pending_count = sum(
                1 for j in self._jobs.values() if j.status in ("queued", "running")
            )
            if pending_count >= self.max_queue_depth():
                raise QueueFullError("Execution queue is full. Please try again later.")

            job_id = str(uuid.uuid4())
            rec = JobRecord(
                job_id=job_id,
                language=language,
                mode=mode,
                status="queued",
                created_at=now,
            )
            self._jobs[job_id] = rec
            self._prune_old_jobs_locked()

        def _worker() -> None:
            with self._lock:
                rec.status = "running"
                rec.started_at = time.time()
            try:
                output = dispatch_fn()
                with self._lock:
                    rec.result = output
                    rec.completed_at = time.time()
                    rec.status = "completed"
            except Exception as exc:
                with self._lock:
                    rec.completed_at = time.time()
                    rec.status = "failed"
                    rec.error = f"Execution worker failed ({type(exc).__name__})"

        self._executor.submit(_worker)
        return rec

    def get_job(self, job_id: str) -> Optional[JobRecord]:
        with self._lock:
            rec = self._jobs.get(job_id)
            if rec is None:
                return None
            return JobRecord(
                job_id=rec.job_id,
                language=rec.language,
                mode=rec.mode,
                status=rec.status,
                created_at=rec.created_at,
                started_at=rec.started_at,
                completed_at=rec.completed_at,
                error=rec.error,
                result=dict(rec.result) if rec.result is not None else None,
            )

    def run_batch(
        self,
        tasks: list[tuple[str, Callable[[], dict[str, Any]]]],
        *,
        fail_fast: bool = False,
    ) -> dict[str, Any]:
        """Execute a bounded batch of requests concurrently unless fail_fast stops queued items."""
        results: list[dict[str, Any]] = [None] * len(tasks)  # type: ignore[list-item]
        stop_flag = threading.Event()

        def _run_one(idx: int, lang: str, fn: Callable[[], dict[str, Any]]) -> None:
            if fail_fast and stop_flag.is_set():
                results[idx] = {
                    "index": idx,
                    "language": lang,
                    "status": "skipped",
                    "result": None,
                    "error": "Skipped due to prior failure in fail_fast batch",
                }
                return
            try:
                res = fn()
                status_val = res.get("status", "internal_error")
                if fail_fast and status_val != "accepted":
                    stop_flag.set()
                results[idx] = {
                    "index": idx,
                    "language": lang,
                    "status": status_val,
                    "result": res,
                    "error": None,
                }
            except Exception as exc:
                if fail_fast:
                    stop_flag.set()
                results[idx] = {
                    "index": idx,
                    "language": lang,
                    "status": "internal_error",
                    "result": None,
                    "error": f"Execution failed ({type(exc).__name__})",
                }

        if fail_fast:
            for idx, (lang, fn) in enumerate(tasks):
                _run_one(idx, lang, fn)
        else:
            futures = [
                self._executor.submit(_run_one, idx, lang, fn)
                for idx, (lang, fn) in enumerate(tasks)
            ]
            for fut in futures:
                fut.result()

        succeeded = sum(1 for item in results if item["status"] == "accepted")
        skipped = sum(1 for item in results if item["status"] == "skipped")
        failed = len(results) - succeeded - skipped
        return {
            "total": len(results),
            "succeeded": succeeded,
            "failed": failed,
            "skipped": skipped,
            "results": results,
        }

    def status_snapshot(self) -> dict[str, Any]:
        active_execs, _ = get_active_snapshot()
        with self._lock:
            queued = sum(1 for j in self._jobs.values() if j.status == "queued")
            running = sum(1 for j in self._jobs.values() if j.status == "running")
            retained = len(self._jobs)
        return {
            "backend": "in-process-bounded-semaphore",
            "max_workers": self._max_workers,
            "max_queue_depth": self.max_queue_depth(),
            "active_executions": len(active_execs),
            "queued_jobs": queued,
            "running_jobs": running,
            "completed_jobs_retained": max(0, retained - queued - running),
        }

    def worker_health(self) -> dict[str, Any]:
        docker_ok = False
        try:
            res = subprocess.run(
                ["docker", "info", "--format", "{{.ServerVersion}}"],
                stdin=subprocess.DEVNULL,
                capture_output=True,
                timeout=1.5,
            )
            docker_ok = res.returncode == 0
        except Exception:
            docker_ok = False

        operational_langs = get_operational_languages() if docker_ok else []
        q_stats = self.status_snapshot()
        return {
            "status": "healthy" if (docker_ok and len(operational_langs) > 0) else "degraded",
            "service_instance_id": SERVICE_INSTANCE_ID,
            "docker_available": docker_ok,
            "operational_languages": operational_langs,
            "queue": q_stats,
            "uptime_seconds": round(max(0.0, time.time() - TELEMETRY.started_at), 2),
        }

    def drain(self, timeout_seconds: float = 5.0) -> int:
        """Wait briefly during graceful shutdown for active worker jobs to finish."""
        deadline = time.monotonic() + max(0.0, timeout_seconds)
        while time.monotonic() < deadline:
            with self._lock:
                remaining = sum(
                    1 for j in self._jobs.values() if j.status in ("queued", "running")
                )
            if remaining == 0:
                return 0
            time.sleep(0.05)
        with self._lock:
            return sum(
                1 for j in self._jobs.values() if j.status in ("queued", "running")
            )


JOB_QUEUE = ExecutionJobQueue()
