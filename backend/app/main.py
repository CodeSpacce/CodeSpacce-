from contextlib import asynccontextmanager
import logging
import os

from fastapi import FastAPI, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse

from app.database import (
    Settings,
    check_database_connection,
    close_database_connections,
    get_settings,
)
from app.routes import (
    activity_router,
    assistant_router,
    auth_router,
    compiler_router,
    exports_router,
    files_router,
    folders_router,
    github_router,
    projects_router,
    sharing_router,
)
from app.services.compiler_client import close_shared_compiler_client
from app.services.exceptions import register_domain_exception_handlers


class _BodyLimitExceededError(Exception):
    """Internal signal raised when streaming request body exceeds configured cap."""


class MaxBodySizeMiddleware:
    """Pure ASGI middleware enforcing pre-parse HTTP request body size limits."""

    def __init__(self, app, *, default_settings: Settings, fastapi_app: FastAPI) -> None:
        self.app = app
        self._default_settings = default_settings
        self._fastapi_app = fastapi_app

    def _limit_for_path(self, path: str) -> int:
        override = self._fastapi_app.dependency_overrides.get(get_settings)
        active_settings = override() if callable(override) else self._default_settings
        if path == "/compiler" or path.startswith("/compiler/"):
            return active_settings.max_compiler_proxy_body_bytes
        return active_settings.max_request_body_bytes

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        limit = self._limit_for_path(scope.get("path", ""))
        headers = [(k.lower(), v) for k, v in scope.get("headers", ())]
        content_lengths = [v for k, v in headers if k == b"content-length"]

        if len(content_lengths) > 1:
            resp = JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={"detail": "Duplicate Content-Length headers are not allowed."},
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
                    content={"detail": "Invalid Content-Length header."},
                )
                await resp(scope, receive, send)
                return
            if declared > limit:
                resp = JSONResponse(
                    status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                    content={
                        "detail": f"Request body exceeds maximum allowed size of {limit} bytes."
                    },
                )
                await resp(scope, receive, send)
                return

        received_bytes = 0
        body_too_large = False
        response_started = False

        async def guarded_send(message):
            nonlocal response_started
            if body_too_large:
                return
            if message.get("type") == "http.response.start":
                response_started = True
            await send(message)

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
            await self.app(scope, bounded_receive, guarded_send)
        except _BodyLimitExceededError:
            pass

        if body_too_large and not response_started:
            resp = JSONResponse(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                content={
                    "detail": f"Request body exceeds maximum allowed size of {limit} bytes."
                },
            )
            await resp(scope, receive, send)


def _parse_positive_worker_count(raw_value: str | None) -> int | None:
    if not raw_value:
        return None
    try:
        count = int(raw_value.strip())
    except ValueError:
        return None
    return count if count > 1 else None


def warn_if_multi_worker_rate_limiting() -> int | None:
    """Emit a startup warning when explicit worker env vars indicate >1 worker."""
    logger = logging.getLogger("app.startup")
    for env_name in ("WEB_CONCURRENCY", "UVICORN_WORKERS"):
        worker_count = _parse_positive_worker_count(os.getenv(env_name))
        if worker_count is not None:
            logger.warning(
                "multi_worker_process_local_rate_limits env=%s workers=%d "
                "message='SlidingWindowRateLimiter and CompilerUserQuotaLimiter are process-local; "
                "rate limits are enforced per worker rather than globally across workers.'",
                env_name,
                worker_count,
            )
            return worker_count
    return None


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Manage application startup and shutdown lifecycle."""
    warn_if_multi_worker_rate_limiting()
    yield
    try:
        close_shared_compiler_client()
    finally:
        close_database_connections()


class SelectiveGZipMiddleware:
    """Apply GZipMiddleware (>= minimum_size) while skipping ZIP responses."""

    def __init__(self, app, *, minimum_size: int = 1000) -> None:
        self.app = app
        self._minimum_size = minimum_size

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope.get("path", "").endswith("/export"):
            await self.app(scope, receive, send)
            return

        synthetic_identity = False

        async def guarded_inner_app(inner_scope, inner_receive, inner_send):
            async def tag_zip_send(message):
                nonlocal synthetic_identity
                if message.get("type") == "http.response.start":
                    raw_headers = list(message.get("headers", ()))
                    has_encoding = any(k.lower() == b"content-encoding" for k, _ in raw_headers)
                    is_zip = any(
                        k.lower() == b"content-type"
                        and v.lower().startswith(b"application/zip")
                        for k, v in raw_headers
                    )
                    if is_zip and not has_encoding:
                        synthetic_identity = True
                        raw_headers.append((b"content-encoding", b"identity"))
                        message = {**message, "headers": raw_headers}
                await inner_send(message)

            await self.app(inner_scope, inner_receive, tag_zip_send)

        async def strip_synthetic_send(message):
            if synthetic_identity and message.get("type") == "http.response.start":
                cleaned = [
                    (k, v)
                    for k, v in message.get("headers", ())
                    if not (k.lower() == b"content-encoding" and v == b"identity")
                ]
                message = {**message, "headers": cleaned}
            await send(message)

        gzip_app = GZipMiddleware(guarded_inner_app, minimum_size=self._minimum_size)
        await gzip_app(scope, receive, strip_synthetic_send)


class SecurityHeadersMiddleware:
    """Pure ASGI middleware adding baseline security headers to HTTP responses."""

    _BASE_HEADERS: tuple[tuple[bytes, bytes], ...] = (
        (b"x-content-type-options", b"nosniff"),
        (b"x-frame-options", b"DENY"),
        (b"referrer-policy", b"strict-origin-when-cross-origin"),
        (
            b"permissions-policy",
            b"camera=(), microphone=(), geolocation=(), payment=(), usb=()",
        ),
    )

    def __init__(self, app, *, default_settings: Settings, fastapi_app: FastAPI) -> None:
        self.app = app
        self._default_settings = default_settings
        self._fastapi_app = fastapi_app

    def _is_https_request(self, scope) -> bool:
        if str(scope.get("scheme", "")).lower() == "https":
            return True

        override = self._fastapi_app.dependency_overrides.get(get_settings)
        active_settings = override() if callable(override) else self._default_settings
        if not active_settings.trust_proxy_headers:
            return False

        for key, value in scope.get("headers", ()):
            if key.lower() == b"x-forwarded-proto":
                proto = value.decode("latin-1").split(",")[-1].strip().lower()
                if proto == "https":
                    return True
        return False

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        is_https = self._is_https_request(scope)

        async def send_with_security_headers(message):
            if message.get("type") == "http.response.start":
                raw_headers = list(message.get("headers", ()))
                existing_names = {k.lower() for k, _ in raw_headers}
                for header_name, header_value in self._BASE_HEADERS:
                    if header_name not in existing_names:
                        raw_headers.append((header_name, header_value))
                if is_https and b"strict-transport-security" not in existing_names:
                    raw_headers.append(
                        (
                            b"strict-transport-security",
                            b"max-age=31536000; includeSubDomains",
                        )
                    )
                message = {**message, "headers": raw_headers}
            await send(message)

        await self.app(scope, receive, send_with_security_headers)


settings = get_settings()

app = FastAPI(
    title="CodingPlatform Backend",
    lifespan=lifespan,
)

app.add_middleware(SelectiveGZipMiddleware, minimum_size=1000)
app.add_middleware(MaxBodySizeMiddleware, default_settings=settings, fastapi_app=app)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Request-ID"],
    expose_headers=["Content-Disposition", "X-Total-Count"],
)
app.add_middleware(SecurityHeadersMiddleware, default_settings=settings, fastapi_app=app)

# Core application routes
app.include_router(auth_router)
app.include_router(projects_router)
app.include_router(folders_router)
app.include_router(files_router)

# Integrated backend services
app.include_router(compiler_router)
app.include_router(exports_router)
app.include_router(github_router)
app.include_router(sharing_router)
app.include_router(activity_router)
app.include_router(assistant_router)

# Unified domain exception handling
register_domain_exception_handlers(app)


@app.get("/")
def home():
    return {"message": "Coding Platform Backend is Running!"}


@app.get("/health")
def health():
    return {"status": "healthy"}


@app.get("/health/db")
def database_health():
    if check_database_connection():
        return {"status": "healthy", "database": "connected"}

    return JSONResponse(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        content={"status": "unhealthy", "database": "disconnected"},
    )