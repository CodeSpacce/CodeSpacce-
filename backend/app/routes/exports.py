"""FastAPI router for single-file downloads and streaming ZIP exports."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Response
from fastapi.responses import StreamingResponse

from app.integrations.backend_contracts import (
    Developer4Settings,
    UserDTO,
    WorkspaceStoreProtocol,
    get_authenticated_user,
    get_d4_settings,
    get_workspace_store,
)
from app.services import export_service

router = APIRouter(prefix="/projects/{project_id}", tags=["exports"])

_SECURITY_DOWNLOAD_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
}


@router.get("/files/{file_id}/download")
def download_file(
    project_id: int,
    file_id: int,
    current_user: Annotated[UserDTO, Depends(get_authenticated_user)],
    store: Annotated[WorkspaceStoreProtocol, Depends(get_workspace_store)],
    settings: Annotated[Developer4Settings, Depends(get_d4_settings)],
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
    settings: Annotated[Developer4Settings, Depends(get_d4_settings)],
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
    settings: Annotated[Developer4Settings, Depends(get_d4_settings)],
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
