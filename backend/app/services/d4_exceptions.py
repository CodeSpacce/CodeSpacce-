"""Domain exceptions and FastAPI error mapping for Developer 4 modules.

Status mappings align with origin/Backend's ``backend/app/main.py`` exception
handlers (``{"detail": "..."}``) so Developer 4 routes behave identically once
integrated into CodingPlatform Backend.
"""

from __future__ import annotations

from fastapi import FastAPI, Request, status
from fastapi.responses import JSONResponse

from app.services.token_crypto import MissingEncryptionKeyError, TokenDecryptionError


class ResourceNotFoundError(Exception):
    """Raised when a requested resource does not exist in scope."""


class PermissionDeniedError(Exception):
    """Raised when the authenticated user lacks permission for an action."""


class ResourceConflictError(Exception):
    """Raised on uniqueness, concurrency, or sync conflicts (HTTP 409)."""

    def __init__(self, message: str, *, details: dict | None = None) -> None:
        super().__init__(message)
        self.details = details


class ValidationFailedError(Exception):
    """Raised when domain, path, or security validation fails (HTTP 400)."""


class PayloadTooLargeError(Exception):
    """Raised when file, repository, or archive limits are exceeded (HTTP 413)."""


class UnauthorizedError(Exception):
    """Raised when authentication or external token credentials are invalid (HTTP 401)."""


class RateLimitExceededError(Exception):
    """Raised when an upstream API rate limit is reached (HTTP 429)."""

    def __init__(self, message: str, *, retry_after: int | None = None) -> None:
        super().__init__(message)
        self.retry_after = retry_after


class UpstreamServiceError(Exception):
    """Raised when an external service (e.g., GitHub) fails or times out (HTTP 502)."""


class ConfigurationError(Exception):
    """Raised when required server configuration or encryption keys are missing (HTTP 503)."""


def register_developer4_exception_handlers(target_app: FastAPI) -> None:
    """Register consistent JSON error handlers compatible with CodingPlatform Backend."""
    status_map: dict[type[Exception], int] = {
        ResourceNotFoundError: status.HTTP_404_NOT_FOUND,
        PermissionDeniedError: status.HTTP_403_FORBIDDEN,
        ValidationFailedError: status.HTTP_400_BAD_REQUEST,
        PayloadTooLargeError: status.HTTP_413_CONTENT_TOO_LARGE,
        UnauthorizedError: status.HTTP_401_UNAUTHORIZED,
        UpstreamServiceError: status.HTTP_502_BAD_GATEWAY,
        ConfigurationError: status.HTTP_503_SERVICE_UNAVAILABLE,
        MissingEncryptionKeyError: status.HTTP_503_SERVICE_UNAVAILABLE,
    }
    for exc_type, http_status in status_map.items():

        def _handler(
            _request: Request,
            exc: Exception,
            status_code: int = http_status,
        ) -> JSONResponse:
            return JSONResponse(status_code=status_code, content={"detail": str(exc)})

        target_app.add_exception_handler(exc_type, _handler)

    def _conflict_handler(_request: Request, exc: ResourceConflictError) -> JSONResponse:
        content: dict = {"detail": str(exc)}
        if exc.details is not None:
            content["conflict"] = exc.details
        return JSONResponse(status_code=status.HTTP_409_CONFLICT, content=content)

    def _rate_limit_handler(_request: Request, exc: RateLimitExceededError) -> JSONResponse:
        headers = {"Retry-After": str(exc.retry_after)} if exc.retry_after is not None else {}
        return JSONResponse(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            content={"detail": str(exc)},
            headers=headers,
        )

    def _token_decryption_handler(_request: Request, _exc: TokenDecryptionError) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_401_UNAUTHORIZED,
            content={
                "detail": "Stored GitHub credentials could not be decrypted; please reconnect your GitHub account."
            },
        )

    target_app.add_exception_handler(ResourceConflictError, _conflict_handler)
    target_app.add_exception_handler(RateLimitExceededError, _rate_limit_handler)
    target_app.add_exception_handler(TokenDecryptionError, _token_decryption_handler)
