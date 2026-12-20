from typing import NoReturn

from sqlalchemy.exc import IntegrityError


class ResourceNotFoundError(Exception):
    """Raised when a requested resource does not exist in scope."""


class PermissionDeniedError(Exception):
    """Raised when the authenticated user does not own the target resource."""


class ResourceConflictError(Exception):
    """Raised when an operation violates a uniqueness constraint."""


class ValidationFailedError(Exception):
    """Raised when domain or hierarchy validation fails."""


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
