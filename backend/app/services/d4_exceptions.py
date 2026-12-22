"""Backward-compatible exception re-exports for Developer 4 modules.

All domain exception classes and FastAPI handlers now live centrally in
``app.services.exceptions`` so Developer 2 and Developer 4 share identical
exception types and JSON error envelopes.
"""

from __future__ import annotations

from app.services.exceptions import (
    ConfigurationError,
    MissingEncryptionKeyError,
    PayloadTooLargeError,
    PermissionDeniedError,
    RateLimitExceededError,
    ResourceConflictError,
    ResourceNotFoundError,
    TokenDecryptionError,
    UnauthorizedError,
    UpstreamServiceError,
    ValidationFailedError,
    register_domain_exception_handlers,
)

register_developer4_exception_handlers = register_domain_exception_handlers

__all__ = [
    "ConfigurationError",
    "MissingEncryptionKeyError",
    "PayloadTooLargeError",
    "PermissionDeniedError",
    "RateLimitExceededError",
    "ResourceConflictError",
    "ResourceNotFoundError",
    "TokenDecryptionError",
    "UnauthorizedError",
    "UpstreamServiceError",
    "ValidationFailedError",
    "register_developer4_exception_handlers",
]
