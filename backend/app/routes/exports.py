"""FastAPI router for single-file downloads and streaming ZIP exports."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Response
from fastapi.responses import StreamingResponse

from app.database.config import Settings, get_settings
from app.integrations.backend_contracts import (
    UserDTO,
    WorkspaceStoreProtocol,
    get_authenticated_user,
    get_workspace_store,
)
from app.services import export_service
from app.services.rate_limiter import AUTH_RATE_LIMITER

router = APIRouter(prefix="/projects/{project_id}", tags=["exports"])

EXPORTS_MAX_REQUESTS = 30
EXPORTS_WINDOW_SECONDS = 60

_SECURITY_DOWNLOAD_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
}


def _enforce_export_rate_limit(
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
) -> None:
    AUTH_RATE_LIMITER.check_rate_limit(
        f"exports:user:{current_user.id}",
        max_requests=EXPORTS_MAX_REQUESTS,
        window_seconds=EXPORTS_WINDOW_SECONDS,
        detail="Export rate limit exceeded. Please wait before retrying.",
    )


@router.get("/files/{file_id}/download")
def download_file(
    project_id: int,
    file_id: int,
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
    settings: Annotated[Settings, Depends(get_settings)],
    _rate_limit: Annotated[None, Depends(_enforce_export_rate_limit)],
) -> Response:
    """Download a single source file from an authorized project."""
    payload = export_service.download_single_file(
        store,
        project_id=project_id,
        file_id=file_id,
        user_id=current_user.id,
        settings=settings,
    )
    return Response(
        content=payload.content_bytes,
        media_type=payload.media_type,
        headers={
            **_SECURITY_DOWNLOAD_HEADERS,
            "Content-Disposition": f'attachment; filename="{payload.filename}"',
        },
    )


@router.get("/export")
def export_project(
    project_id: int,
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
    settings: Annotated[Settings, Depends(get_settings)],
    _rate_limit: Annotated[None, Depends(_enforce_export_rate_limit)],
) -> StreamingResponse:
    """Stream a ZIP archive of the entire authorized project."""
    result = export_service.export_project_zip(
        store,
        project_id=project_id,
        user_id=current_user.id,
        settings=settings,
    )
    return StreamingResponse(
        result.stream,
        media_type="application/zip",
        headers={
            **_SECURITY_DOWNLOAD_HEADERS,
            "Content-Disposition": f'attachment; filename="{result.filename}"',
        },
    )


@router.get("/folders/{folder_id}/export")
def export_folder(
    project_id: int,
    folder_id: int,
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
    settings: Annotated[Settings, Depends(get_settings)],
    _rate_limit: Annotated[None, Depends(_enforce_export_rate_limit)],
) -> StreamingResponse:
    """Stream a ZIP archive of a selected folder and its nested contents."""
    result = export_service.export_folder_zip(
        store,
        project_id=project_id,
        folder_id=folder_id,
        user_id=current_user.id,
        settings=settings,
    )
    return StreamingResponse(
        result.stream,
        media_type="application/zip",
        headers={
            **_SECURITY_DOWNLOAD_HEADERS,
            "Content-Disposition": f'attachment; filename="{result.filename}"',
        },
    )
