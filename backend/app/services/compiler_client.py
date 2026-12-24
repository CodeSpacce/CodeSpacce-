"""Synchronous HTTP client bridging backend (:8000) to Compiler Engine (:8001)."""

from __future__ import annotations

from typing import Any

from fastapi import HTTPException, status
import httpx

from app.database.config import Settings


class CompilerServiceClient:
    """Forwards authenticated requests to the isolated Compiler Engine over HTTP."""

    def __init__(self, settings: Settings) -> None:
        self._base_url = settings.compiler_service_url.rstrip("/")
        self._timeout = httpx.Timeout(settings.compiler_timeout_seconds, connect=5.0)
        self._internal_token = (settings.compiler_internal_token or "").strip()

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
        try:
            with httpx.Client(timeout=self._timeout) as client:
                response = client.request(
                    method=method,
                    url=url,
                    json=json_body,
                    headers=self._headers(request_id=request_id),
                )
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
