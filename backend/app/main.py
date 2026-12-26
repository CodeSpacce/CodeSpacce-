from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.database import (
    check_database_connection,
    close_database_connections,
    get_settings,
)
from app.integrations.sqlalchemy_export_store import (
    get_live_authenticated_user,
    get_live_export_store,
)
from app.routes import auth_router, files_router, folders_router, projects_router
from app.routes.exports import create_exports_router
from app.services.d4_exceptions import register_developer4_exception_handlers
from app.services.exceptions import (
    PermissionDeniedError,
    ResourceConflictError,
    ResourceNotFoundError,
    ValidationFailedError,
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Manage application startup and shutdown lifecycle."""
    yield
    close_database_connections()


settings = get_settings()
app = FastAPI(title="CodingPlatform Backend", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
    expose_headers=["Content-Disposition"],
)

app.include_router(auth_router)
app.include_router(projects_router)
app.include_router(folders_router)
app.include_router(files_router)
app.include_router(
    create_exports_router(
        user_dependency=get_live_authenticated_user,
        store_dependency=get_live_export_store,
    )
)


def _register_domain_exception_handlers(target_app: FastAPI) -> None:
    status_map: dict[type[Exception], int] = {
        ResourceNotFoundError: status.HTTP_404_NOT_FOUND,
        PermissionDeniedError: status.HTTP_403_FORBIDDEN,
        ResourceConflictError: status.HTTP_409_CONFLICT,
        ValidationFailedError: status.HTTP_400_BAD_REQUEST,
    }
    for exc_type, http_status in status_map.items():
        async def _handler(
            _request: Request,
            exc: Exception,
            status_code: int = http_status,
        ) -> JSONResponse:
            return JSONResponse(status_code=status_code, content={"detail": str(exc)})

        target_app.add_exception_handler(exc_type, _handler)


_register_domain_exception_handlers(app)
register_developer4_exception_handlers(app)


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
