from app.routes.auth import get_current_user, router as auth_router
from app.routes.compiler import router as compiler_router
from app.routes.files import router as files_router
from app.routes.folders import router as folders_router
from app.routes.projects import router as projects_router

__all__ = [
    "auth_router",
    "compiler_router",
    "files_router",
    "folders_router",
    "get_current_user",
    "projects_router",
]
