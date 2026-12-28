from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user import User
from app.routes.auth import get_current_user
from app.schemas.folder import FolderCreate, FolderResponse, FolderUpdate
from app.services import folder_service

router = APIRouter(prefix="/projects/{project_id}/folders", tags=["folders"])


@router.post("", response_model=FolderResponse, status_code=status.HTTP_201_CREATED)
def create_folder(
    project_id: int,
    payload: FolderCreate,
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
) -> FolderResponse:
    """Create a root or nested folder inside an owned project."""
    folder = folder_service.create_folder(
        db,
        project_id=project_id,
        owner_id=current_user.id,
        data=payload,
    )
    return FolderResponse.model_validate(folder)


@router.get("", response_model=list[FolderResponse])
def list_folders(
    project_id: int,
    response: Response,
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
    limit: int | None = Query(default=None, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> list[FolderResponse]:
    """List folders inside a viewer-accessible project."""
    folders, total = folder_service.list_project_folders_paginated(
        db,
        project_id=project_id,
        owner_id=current_user.id,
        limit=limit,
        offset=offset,
    )
    if total is not None:
        response.headers["X-Total-Count"] = str(total)
    return [FolderResponse.model_validate(folder) for folder in folders]


@router.get("/{folder_id}", response_model=FolderResponse)
def get_folder(
    project_id: int,
    folder_id: int,
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
) -> FolderResponse:
    """Retrieve folder details within an owned project."""
    folder = folder_service.get_folder_details(
        db,
        project_id=project_id,
        folder_id=folder_id,
        owner_id=current_user.id,
    )
    return FolderResponse.model_validate(folder)


@router.patch("/{folder_id}", response_model=FolderResponse)
def update_folder(
    project_id: int,
    folder_id: int,
    payload: FolderUpdate,
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
) -> FolderResponse:
    """Rename or move a folder within an owned project."""
    folder = folder_service.update_folder(
        db,
        project_id=project_id,
        folder_id=folder_id,
        owner_id=current_user.id,
        data=payload,
    )
    return FolderResponse.model_validate(folder)


@router.delete("/{folder_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_folder(
    project_id: int,
    folder_id: int,
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
) -> Response:
    """Delete a folder and its nested subfolders and files."""
    folder_service.delete_folder(
        db,
        project_id=project_id,
        folder_id=folder_id,
        owner_id=current_user.id,
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
