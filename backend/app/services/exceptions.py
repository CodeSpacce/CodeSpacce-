from __future__ import annotations

import logging
from typing import NoReturn

from fastapi import FastAPI, Request, status
from fastapi.responses import JSONResponse
from sqlalchemy.exc import IntegrityError

from app.services.token_crypto import MissingEncryptionKeyError, TokenDecryptionError

logger = logging.getLogger(__name__)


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
    """Raised when domain, path, hierarchy, or security validation fails (HTTP 400)."""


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


def register_domain_exception_handlers(target_app: FastAPI) -> None:
    """Register unified backend domain and fallback exception handlers once per app."""
    if getattr(target_app.state, "_domain_exception_handlers_registered", False):
        return
    target_app.state._domain_exception_handlers_registered = True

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

    def _rate_limit_handler(
        _request: Request,
        exc: RateLimitExceededError,
    ) -> JSONResponse:
        headers = (
            {"Retry-After": str(exc.retry_after)}
            if exc.retry_after is not None
            else {}
        )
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

    def _unhandled_exception_handler(
        request: Request,
        exc: Exception,
    ) -> JSONResponse:
        logger.exception(
            "Unhandled internal error on %s %s",
            request.method,
            request.url.path,
            exc_info=exc,
        )
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={"detail": "Internal server error."},
        )

    target_app.add_exception_handler(ResourceConflictError, _conflict_handler)
    target_app.add_exception_handler(RateLimitExceededError, _rate_limit_handler)
    target_app.add_exception_handler(TokenDecryptionError, _token_decryption_handler)
    target_app.add_exception_handler(Exception, _unhandled_exception_handler)


def extract_pg_error_info(exc: IntegrityError) -> tuple[str | None, str | None]:
    """Extract PostgreSQL (sqlstate, constraint_name) across psycopg 3 and pg8000."""
    orig = getattr(exc, "orig", None)
    if orig is None:
        return None, None

    sqlstate = getattr(orig, "sqlstate", None)
    diag = getattr(orig, "diag", None)
    constraint_name = getattr(diag, "constraint_name", None) if diag is not None else None
    if sqlstate is not None or constraint_name is not None:
        return sqlstate, constraint_name

    args = getattr(orig, "args", ())
    if args and isinstance(args[0], dict):
        payload = args[0]
        return payload.get("C"), payload.get("n")

    return None, None


def handle_pg_integrity_error(
    exc: IntegrityError,
    *,
    unique_message: str,
    fk_message: str,
) -> NoReturn:
    """Map known PostgreSQL IntegrityError codes without masking unexpected errors."""
    sqlstate, _constraint = extract_pg_error_info(exc)
    if sqlstate == "23505":
        raise ResourceConflictError(unique_message) from exc
    if sqlstate == "23503":
        raise ResourceNotFoundError(fk_message) from exc
    raise exc
