from contextlib import asynccontextmanager
import os
import secrets

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse

from app.routes.execution import router as execution_router
from app.services.job_queue import JOB_QUEUE
from app.services.languages import get_operational_languages
from app.services.orphan_recovery import reconcile_orphans
from app.services.telemetry import TELEMETRY

DEFAULT_MAX_REQUEST_BODY_BYTES = 16 * 1024 * 1024  # 16 MiB


def get_max_request_body_bytes() -> int:
    raw = os.getenv("COMPILER_MAX_REQUEST_BODY_BYTES", "").strip()
    if not raw:
        return DEFAULT_MAX_REQUEST_BODY_BYTES
    try:
        parsed = int(raw)
        return parsed if parsed > 0 else DEFAULT_MAX_REQUEST_BODY_BYTES
    except ValueError:
        return DEFAULT_MAX_REQUEST_BODY_BYTES


class MaxBodySizeMiddleware:
    """Pure ASGI middleware enforcing strict pre-parse HTTP request body size caps."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        limit = get_max_request_body_bytes()
        headers = [
            (k.lower(), v) for k, v in scope.get("headers", ())
        ]
        content_lengths = [v for k, v in headers if k == b"content-length"]
        if len(content_lengths) > 1:
            resp = JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={"detail": "Duplicate Content-Length headers are not allowed"},
            )
            await resp(scope, receive, send)
            return

        if content_lengths:
            try:
                declared = int(content_lengths[0].decode("ascii"))
            except (UnicodeDecodeError, ValueError):
                declared = -1
            if declared < 0:
                resp = JSONResponse(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    content={"detail": "Invalid Content-Length header"},
                )
                await resp(scope, receive, send)
                return
            if declared > limit:
                resp = JSONResponse(
                    status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                    content={"detail": f"Request body exceeds maximum allowed size of {limit} bytes"},
                )
                await resp(scope, receive, send)
                return

        received_bytes = 0
        body_too_large = False

        async def bounded_receive():
            nonlocal received_bytes, body_too_large
            message = await receive()
            if message.get("type") == "http.request":
                chunk = message.get("body", b"")
                received_bytes += len(chunk)
                if received_bytes > limit:
                    body_too_large = True
                    raise _BodyLimitExceededError()
            return message

        try:
            await self.app(scope, bounded_receive, send)
        except _BodyLimitExceededError:
            resp = JSONResponse(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                content={"detail": f"Request body exceeds maximum allowed size of {limit} bytes"},
            )
            await resp(scope, receive, send)


class _BodyLimitExceededError(Exception):
    """Internal control-flow signal when streaming ASGI body exceeds limit."""


_WEAK_COMPILER_TOKENS = frozenset(
    {
        "changeme",
        "change-me",
        "secret",
        "dev-secret",
        "local_dev_secret",
        "local-dev-secret",
        "test-secret",
        "password",
        "local_dev_password",
        "replace-with-shared-internal-token",
    }
)
_WEAK_COMPILER_SUBSTRINGS = (
    "changeme",
    "change-me",
    "dev-secret",
    "local_dev_secret",
    "local-dev-secret",
    "test-secret",
    "replace-with-shared-internal-token",
)


def _get_compiler_environment() -> str:
    return (
        os.getenv("ENVIRONMENT") or os.getenv("APP_ENV") or "development"
    ).strip().lower()


def _is_weak_compiler_token(token: str) -> bool:
    if len(token) < 16:
        return True
    lowered = token.lower()
    if (
        lowered in _WEAK_COMPILER_TOKENS
        or any(sub in lowered for sub in _WEAK_COMPILER_SUBSTRINGS)
        or len(set(token)) < 6
    ):
        return True
    return False


def validate_compiler_startup_security() -> None:
    """Fail fast in production/staging if COMPILER_INTERNAL_TOKEN is missing or weak."""
    if _get_compiler_environment() not in {"production", "staging"}:
        return
    expected = os.getenv("COMPILER_INTERNAL_TOKEN", "").strip()
    if _is_weak_compiler_token(expected):
        raise RuntimeError(
            "COMPILER_INTERNAL_TOKEN must be configured with a strong secret (>= 16 chars) in production and staging."
        )


def verify_internal_token(
    x_compiler_internal_token: str | None = Header(default=None, alias="X-Compiler-Internal-Token"),
) -> None:
    """Enforce internal shared-secret header (fail closed in production/staging)."""
    expected = os.getenv("COMPILER_INTERNAL_TOKEN", "").strip()
    if not expected:
        if _get_compiler_environment() in {"production", "staging"}:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Compiler internal authentication is not configured.",
            )
        return
    if not x_compiler_internal_token or not secrets.compare_digest(
        x_compiler_internal_token, expected
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing compiler internal authentication token",
        )


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Run startup security validation, orphan recovery, and drain in-flight jobs."""
    validate_compiler_startup_security()
    reconcile_orphans()
    yield
    JOB_QUEUE.drain(timeout_seconds=5.0)


app = FastAPI(
    title="Local Compiler Engine",
    description="Self-hosted code execution API",
    version="1.0.0",
    lifespan=lifespan,
)

_default_cors = "http://localhost:5173,http://127.0.0.1:5173"
_cors_origins = [
    origin.strip()
    for origin in os.getenv("COMPILER_CORS_ORIGINS", _default_cors).split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "X-Compiler-Internal-Token", "X-Request-ID"],
)
app.add_middleware(MaxBodySizeMiddleware)

app.include_router(execution_router, dependencies=[Depends(verify_internal_token)])


@app.get("/")
def home():
    return {
        "message": "Local Compiler Engine is running"
    }


@app.get("/health")
def health():
    return {
        "status": "healthy",
        "service": "compiler-engine"
    }


@app.get("/languages")
def languages():
    return {
        "languages": get_operational_languages()
    }


@app.get("/queue/status", dependencies=[Depends(verify_internal_token)])
def queue_status():
    return JOB_QUEUE.status_snapshot()


@app.get("/health/workers")
def worker_health():
    return JOB_QUEUE.worker_health()


@app.get("/metrics", dependencies=[Depends(verify_internal_token)])
def metrics(format: str = Query(default="json")):
    q_stats = JOB_QUEUE.status_snapshot()
    if format.strip().lower() == "prometheus":
        return PlainTextResponse(
            content=TELEMETRY.prometheus_text(queue_stats=q_stats),
            media_type="text/plain; version=0.0.4",
        )
    return TELEMETRY.snapshot(queue_stats=q_stats)
