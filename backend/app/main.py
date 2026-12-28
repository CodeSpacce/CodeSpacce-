from contextlib import asynccontextmanager

from fastapi import FastAPI, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.database import (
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
from app.services.exceptions import register_domain_exception_handlers


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Manage application startup and shutdown lifecycle."""
    yield
    close_database_connections()


settings = get_settings()

app = FastAPI(
    title="CodingPlatform Backend",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Request-ID"],
    expose_headers=["Content-Disposition"],
)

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