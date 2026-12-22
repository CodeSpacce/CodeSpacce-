from fastapi import FastAPI, HTTPException, status
from fastapi.testclient import TestClient
from pydantic import BaseModel

from app.main import app as main_app
from app.services import d4_exceptions, exceptions
from app.services.exceptions import (
    PayloadTooLargeError,
    PermissionDeniedError,
    RateLimitExceededError,
    ResourceConflictError,
    ResourceNotFoundError,
    UnauthorizedError,
    UpstreamServiceError,
    ValidationFailedError,
    register_domain_exception_handlers,
)


class _SamplePayload(BaseModel):
    count: int


def _build_exception_test_app() -> FastAPI:
    test_app = FastAPI()
    register_domain_exception_handlers(test_app)

    @test_app.get("/not-found")
    def _not_found() -> None:
        raise ResourceNotFoundError("Project not found.")

    @test_app.get("/forbidden")
    def _forbidden() -> None:
        raise PermissionDeniedError("Access denied.")

    @test_app.get("/conflict")
    def _conflict() -> None:
        raise ResourceConflictError("Duplicate path.")

    @test_app.get("/conflict-details")
    def _conflict_details() -> None:
        raise ResourceConflictError(
            "Concurrent modification.",
            details={"file_id": 7, "expected_version": 1, "current_version": 2},
        )

    @test_app.get("/validation")
    def _validation() -> None:
        raise ValidationFailedError("Invalid path segment.")

    @test_app.get("/too-large")
    def _too_large() -> None:
        raise PayloadTooLargeError("Archive exceeds limit.")

    @test_app.get("/unauthorized")
    def _unauthorized() -> None:
        raise UnauthorizedError("Invalid credentials.")

    @test_app.get("/rate-limit")
    def _rate_limit() -> None:
        raise RateLimitExceededError("Rate limit exceeded.", retry_after=45)

    @test_app.get("/upstream")
    def _upstream() -> None:
        raise UpstreamServiceError("GitHub upstream error.")

    @test_app.get("/http-exc")
    def _http_exc() -> None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing token.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    @test_app.post("/pydantic-validation")
    def _pydantic_validation(body: _SamplePayload) -> dict[str, int]:
        return {"count": body.count}

    @test_app.get("/unhandled")
    def _unhandled() -> None:
        raise RuntimeError("secret_db_password=super-secret-value")

    return test_app


def test_d4_exceptions_reexports_identical_classes() -> None:
    assert d4_exceptions.ResourceNotFoundError is exceptions.ResourceNotFoundError
    assert d4_exceptions.PermissionDeniedError is exceptions.PermissionDeniedError
    assert d4_exceptions.ResourceConflictError is exceptions.ResourceConflictError
    assert d4_exceptions.ValidationFailedError is exceptions.ValidationFailedError
    assert d4_exceptions.PayloadTooLargeError is exceptions.PayloadTooLargeError
    assert d4_exceptions.UnauthorizedError is exceptions.UnauthorizedError
    assert d4_exceptions.RateLimitExceededError is exceptions.RateLimitExceededError
    assert d4_exceptions.UpstreamServiceError is exceptions.UpstreamServiceError
    assert (
        d4_exceptions.register_developer4_exception_handlers
        is exceptions.register_domain_exception_handlers
    )


def test_unified_domain_exception_status_codes_and_envelopes() -> None:
    client = TestClient(_build_exception_test_app(), raise_server_exceptions=False)

    r_404 = client.get("/not-found")
    assert r_404.status_code == 404
    assert r_404.json() == {"detail": "Project not found."}

    r_403 = client.get("/forbidden")
    assert r_403.status_code == 403
    assert r_403.json() == {"detail": "Access denied."}

    r_409 = client.get("/conflict")
    assert r_409.status_code == 409
    assert r_409.json() == {"detail": "Duplicate path."}

    r_409_details = client.get("/conflict-details")
    assert r_409_details.status_code == 409
    assert r_409_details.json() == {
        "detail": "Concurrent modification.",
        "conflict": {"file_id": 7, "expected_version": 1, "current_version": 2},
    }

    r_400 = client.get("/validation")
    assert r_400.status_code == 400
    assert r_400.json() == {"detail": "Invalid path segment."}

    r_413 = client.get("/too-large")
    assert r_413.status_code == 413
    assert r_413.json() == {"detail": "Archive exceeds limit."}

    r_401 = client.get("/unauthorized")
    assert r_401.status_code == 401
    assert r_401.json() == {"detail": "Invalid credentials."}

    r_429 = client.get("/rate-limit")
    assert r_429.status_code == 429
    assert r_429.headers.get("retry-after") == "45"
    assert r_429.json() == {"detail": "Rate limit exceeded."}

    r_502 = client.get("/upstream")
    assert r_502.status_code == 502
    assert r_502.json() == {"detail": "GitHub upstream error."}


def test_http_exception_validation_and_safe_500_preserved() -> None:
    client = TestClient(_build_exception_test_app(), raise_server_exceptions=False)

    http_res = client.get("/http-exc")
    assert http_res.status_code == 401
    assert http_res.headers.get("www-authenticate") == "Bearer"
    assert http_res.json() == {"detail": "Missing token."}

    val_res = client.post("/pydantic-validation", json={"count": "not-an-int"})
    assert val_res.status_code == 422
    assert "detail" in val_res.json()

    err_res = client.get("/unhandled")
    assert err_res.status_code == 500
    assert err_res.json() == {"detail": "Internal server error."}
    assert "super-secret-value" not in err_res.text
    assert "Traceback" not in err_res.text


def test_no_duplicate_handler_registrations_and_main_app_wired() -> None:
    fresh_app = FastAPI()
    register_domain_exception_handlers(fresh_app)
    initial_handlers = dict(fresh_app.exception_handlers)
    register_domain_exception_handlers(fresh_app)
    assert fresh_app.exception_handlers == initial_handlers

    expected_types = {
        ResourceNotFoundError,
        PermissionDeniedError,
        ResourceConflictError,
        ValidationFailedError,
        PayloadTooLargeError,
        UnauthorizedError,
        RateLimitExceededError,
        UpstreamServiceError,
        Exception,
    }
    assert expected_types.issubset(main_app.exception_handlers.keys())
