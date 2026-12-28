from app.routes.activity import router as activity_router
from app.routes.assistant import router as assistant_router
from app.routes.auth import get_current_user, router as auth_router
from app.routes.compiler import router as compiler_router
from app.routes.exports import router as exports_router
from app.routes.files import router as files_router
from app.routes.folders import router as folders_router
from app.routes.github import router as github_router
from app.routes.projects import router as projects_router
from app.routes.sharing import router as sharing_router

__all__ = [
    "activity_router",
    "assistant_router",
    "auth_router",
    "compiler_router",
    "exports_router",
    "files_router",
    "folders_router",
    "get_current_user",
    "github_router",
    "projects_router",
    "sharing_router",
]
