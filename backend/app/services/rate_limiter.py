"""Thread-safe per-user sliding-window rate limiter and concurrency quota guard."""

from __future__ import annotations

from collections import deque
from collections.abc import Generator
from contextlib import contextmanager
import threading
import time

from fastapi import HTTPException, status


class CompilerUserQuotaLimiter:
    """Enforces per-user execution request rate and concurrent in-flight execution caps."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._requests: dict[int, deque[float]] = {}
        self._active_counts: dict[int, int] = {}

    def check_rate_limit(self, user_id: int, *, max_requests: int, window_seconds: int) -> None:
        now = time.monotonic()
        cutoff = now - float(window_seconds)
        with self._lock:
            history = self._requests.setdefault(user_id, deque())
            while history and history[0] <= cutoff:
                history.popleft()
            if len(history) >= max_requests:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Compiler execution rate limit exceeded. Please wait before retrying.",
                )
            history.append(now)

    @contextmanager
    def concurrency_slot(self, user_id: int, *, max_concurrent: int) -> Generator[None, None, None]:
        with self._lock:
            current = self._active_counts.get(user_id, 0)
            if current >= max_concurrent:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many concurrent compiler executions for your account.",
                )
            self._active_counts[user_id] = current + 1
        try:
            yield
        finally:
            with self._lock:
                remaining = self._active_counts.get(user_id, 1) - 1
                if remaining <= 0:
                    self._active_counts.pop(user_id, None)
                else:
                    self._active_counts[user_id] = remaining

    def reset_for_tests(self) -> None:
        with self._lock:
            self._requests.clear()
            self._active_counts.clear()


COMPILER_QUOTA_LIMITER = CompilerUserQuotaLimiter()
