from typing import Annotated

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user import User
from app.routes.auth import get_current_user
from app.schemas.file import (
    FileCreate,
    FileMove,
    FileResponse,
    FileSummaryResponse,
    FileUpdate,
)
from app.services import file_service

router = APIRouter(prefix="/projects/{project_id}/files", tags=["files"])


@router.post("", response_model=FileResponse, status_code=status.HTTP_201_CREATED)
def create_file(
    project_id: int,
    payload: FileCreate,
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
) -> FileResponse:
    """Create a new file inside an owned project."""
    file_obj = file_service.create_file(
        db,
        project_id=project_id,
        owner_id=current_user.id,
        data=payload,
    )
    return FileResponse.model_validate(file_obj)


@router.get("", response_model=list[FileSummaryResponse])
def list_files(
    project_id: int,
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
) -> list[FileSummaryResponse]:
    """List all files inside an owned project."""
    files = file_service.list_project_files(
        db,
        project_id=project_id,
        owner_id=current_user.id,
    )
    return [FileSummaryResponse.model_validate(file_obj) for file_obj in files]


@router.get("/{file_id}", response_model=FileResponse)
def get_file(
    project_id: int,
    file_id: int,
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
) -> FileResponse:
    """Retrieve file details and source content within an owned project."""
    file_obj = file_service.get_file_details(
        db,
        project_id=project_id,
        file_id=file_id,
        owner_id=current_user.id,
    )
    return FileResponse.model_validate(file_obj)


@router.patch("/{file_id}", response_model=FileResponse)
def update_file(
    project_id: int,
    file_id: int,
    payload: FileUpdate,
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
) -> FileResponse:
    """Update a file's name, language, and/or content."""
    file_obj = file_service.update_file(
        db,
        project_id=project_id,
        file_id=file_id,
        owner_id=current_user.id,
        data=payload,
    )
    return FileResponse.model_validate(file_obj)


@router.patch("/{file_id}/move", response_model=FileResponse)
def move_file(
    project_id: int,
    file_id: int,
    payload: FileMove,
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
) -> FileResponse:
    """Move a file to another folder within the same project or to project root."""
    file_obj = file_service.move_file(
        db,
        project_id=project_id,
        file_id=file_id,
        owner_id=current_user.id,
        data=payload,
    )
    return FileResponse.model_validate(file_obj)


@router.delete("/{file_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_file(
    project_id: int,
    file_id: int,
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
) -> Response:
    """Delete a file from an owned project."""
    file_service.delete_file(
        db,
        project_id=project_id,
        file_id=file_id,
        owner_id=current_user.id,
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
