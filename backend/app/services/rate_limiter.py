"""Thread-safe per-user sliding-window rate limiter and concurrency quota guard."""

from __future__ import annotations

from collections import deque
from collections.abc import Generator
from contextlib import contextmanager
import ipaddress
import math
import threading
import time

from fastapi import HTTPException, Request, status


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


class SlidingWindowRateLimiter:
    """Thread-safe in-memory sliding-window rate limiter for auth endpoints.

    Note: State is process-local. Under multi-worker deployments, each worker
    tracks limits independently unless backed by a shared store (e.g. Redis).
    """

    def __init__(self, *, max_tracked_keys: int = 10_000) -> None:
        self._lock = threading.Lock()
        self._requests: dict[str, deque[float]] = {}
        self._max_tracked_keys = max(100, max_tracked_keys)

    def _prune_expired_keys_locked(self, now: float, window_seconds: int) -> None:
        cutoff = now - float(window_seconds)
        stale_keys = [
            key
            for key, history in self._requests.items()
            if not history or history[-1] <= cutoff
        ]
        for key in stale_keys:
            self._requests.pop(key, None)

    def check_rate_limit(
        self,
        key: str,
        *,
        max_requests: int,
        window_seconds: int,
        detail: str = "Too many authentication attempts. Please try again later.",
    ) -> None:
        now = time.monotonic()
        cutoff = now - float(window_seconds)
        with self._lock:
            if len(self._requests) >= self._max_tracked_keys and key not in self._requests:
                self._prune_expired_keys_locked(now, window_seconds)
                if len(self._requests) >= self._max_tracked_keys:
                    oldest_key = next(iter(self._requests))
                    self._requests.pop(oldest_key, None)

            history = self._requests.setdefault(key, deque())
            while history and history[0] <= cutoff:
                history.popleft()
            if len(history) >= max_requests:
                retry_after = max(1, math.ceil(float(window_seconds) - (now - history[0])))
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=detail,
                    headers={"Retry-After": str(retry_after)},
                )
            history.append(now)

    def reset_for_tests(self) -> None:
        with self._lock:
            self._requests.clear()


def extract_client_ip(request: Request, *, trust_proxy_headers: bool) -> str:
    """Resolve client IP from socket peer, or trusted reverse-proxy headers.

    When ``trust_proxy_headers`` is True (safe ONLY when the backend is strictly
    unreachable except through a single trusted reverse proxy such as Nginx
    configured with ``proxy_set_header X-Real-IP $remote_addr`` and
    ``proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for``), prefer
    ``X-Real-IP`` and otherwise take the rightmost valid ``X-Forwarded-For`` entry.
    """
    if trust_proxy_headers:
        real_ip = request.headers.get("x-real-ip", "").strip()
        if real_ip:
            try:
                return str(ipaddress.ip_address(real_ip))
            except ValueError:
                pass
        forwarded_for = request.headers.get("x-forwarded-for", "")
        if forwarded_for:
            for raw_entry in reversed(forwarded_for.split(",")):
                candidate = raw_entry.strip()
                if not candidate:
                    continue
                try:
                    return str(ipaddress.ip_address(candidate))
                except ValueError:
                    continue
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


AUTH_RATE_LIMITER = SlidingWindowRateLimiter()
