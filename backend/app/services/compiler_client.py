"""Synchronous HTTP client bridging backend (:8000) to Compiler Engine (:8001)."""

from __future__ import annotations

import threading
from typing import Any

from fastapi import HTTPException, status
import httpx

from app.database.config import Settings

_REAL_HTTPX_CLIENT_CLS = httpx.Client
_COMPILER_POOL_LIMITS = httpx.Limits(
    max_connections=100,
    max_keepalive_connections=20,
)
_client_lock = threading.Lock()
_shared_client: httpx.Client | None = None
_shared_client_cls: type[httpx.Client] | None = None


def get_shared_compiler_client() -> httpx.Client:
    """Return a thread-safe shared httpx.Client, recreating only if closed or monkeypatched."""
    global _shared_client, _shared_client_cls

    with _client_lock:
        is_closed = bool(getattr(_shared_client, "is_closed", False))
        if (
            _shared_client is None
            or is_closed
            or httpx.Client is not _shared_client_cls
        ):
            _shared_client = httpx.Client(limits=_COMPILER_POOL_LIMITS)
            _shared_client_cls = httpx.Client
        return _shared_client


def close_shared_compiler_client() -> None:
    """Close and reset the shared compiler httpx.Client during shutdown or test cleanup."""
    global _shared_client, _shared_client_cls

    with _client_lock:
        if _shared_client is not None:
            close_fn = getattr(_shared_client, "close", None)
            if callable(close_fn):
                close_fn()
        _shared_client = None
        _shared_client_cls = None


class CompilerServiceClient:
    """Forwards authenticated requests to the isolated Compiler Engine over HTTP."""

    def __init__(
        self,
        settings: Settings,
        *,
        client: httpx.Client | None = None,
    ) -> None:
        self._base_url = settings.compiler_service_url.rstrip("/")
        self._timeout = httpx.Timeout(settings.compiler_timeout_seconds, connect=5.0)
        self._internal_token = (settings.compiler_internal_token or "").strip()
        self._injected_client = client

    def _headers(self, request_id: str | None = None) -> dict[str, str]:
        headers: dict[str, str] = {"Content-Type": "application/json"}
        if self._internal_token:
            headers["X-Compiler-Internal-Token"] = self._internal_token
        if request_id:
            headers["X-Request-ID"] = request_id
        return headers

    def _request(
        self,
        method: str,
        path: str,
        *,
        json_body: dict[str, Any] | None = None,
        request_id: str | None = None,
    ) -> Any:
        url = f"{self._base_url}{path}"
        http_client = (
            self._injected_client
            if self._injected_client is not None
            else get_shared_compiler_client()
        )
        request_kwargs: dict[str, Any] = {
            "method": method,
            "url": url,
            "json": json_body,
            "headers": self._headers(request_id=request_id),
        }
        if isinstance(http_client, _REAL_HTTPX_CLIENT_CLS):
            request_kwargs["timeout"] = self._timeout
        try:
            response = http_client.request(**request_kwargs)
        except httpx.TimeoutException as exc:
            raise HTTPException(
                status_code=status.HTTP_504_GATEWAY_TIMEOUT,
                detail="Compiler service timed out while processing execution request.",
            ) from exc
        except httpx.RequestError as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Compiler execution service is currently unavailable.",
            ) from exc

        if response.status_code >= 400:
            detail: Any = f"Compiler service returned HTTP {response.status_code}."
            try:
                err_payload = response.json()
                if isinstance(err_payload, dict) and "detail" in err_payload:
                    detail = err_payload["detail"]
            except ValueError:
                pass
            raise HTTPException(status_code=response.status_code, detail=detail)

        try:
            return response.json()
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Compiler service returned an invalid JSON response.",
            ) from exc

    def list_languages(self, *, request_id: str | None = None) -> dict[str, Any]:
        return self._request("GET", "/languages", request_id=request_id)

    def execute(self, payload: dict[str, Any], *, request_id: str | None = None) -> dict[str, Any]:
        return self._request("POST", "/execute", json_body=payload, request_id=request_id)

    def submit_async(self, payload: dict[str, Any], *, request_id: str | None = None) -> dict[str, Any]:
        return self._request("POST", "/execute/async", json_body=payload, request_id=request_id)

    def get_job_status(self, job_id: str, *, request_id: str | None = None) -> dict[str, Any]:
        return self._request("GET", f"/executions/{job_id}", request_id=request_id)

    def execute_batch(self, payload: dict[str, Any], *, request_id: str | None = None) -> dict[str, Any]:
        return self._request("POST", "/execute/batch", json_body=payload, request_id=request_id)

    def debug(self, payload: dict[str, Any], *, request_id: str | None = None) -> dict[str, Any]:
        return self._request("POST", "/debug", json_body=payload, request_id=request_id)

    def worker_health(self, *, request_id: str | None = None) -> dict[str, Any]:
        return self._request("GET", "/health/workers", request_id=request_id)
