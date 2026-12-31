from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.integrations.backend_contracts import ProjectRole
from app.models.user import User
from app.routes.auth import get_current_user
from app.schemas.project import (
    ProjectCreate,
    ProjectResponse,
    ProjectUpdate,
    SharedProjectResponse,
)
from app.services import project_service

router = APIRouter(prefix="/projects", tags=["projects"])


@router.post("", response_model=ProjectResponse, status_code=status.HTTP_201_CREATED)
def create_project(
    payload: ProjectCreate,
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
) -> ProjectResponse:
    """Create a new project owned by the authenticated user."""
    project = project_service.create_project(db, owner_id=current_user.id, data=payload)
    return ProjectResponse.model_validate(project)


@router.get("", response_model=list[ProjectResponse])
def list_projects(
    response: Response,
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
    limit: int | None = Query(default=None, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    q: str | None = Query(default=None, max_length=255),
) -> list[ProjectResponse]:
    """List all projects accessible to the authenticated user, optionally filtered by query."""
    projects, total = project_service.list_user_projects_paginated(
        db,
        owner_id=current_user.id,
        limit=limit,
        offset=offset,
        q=q,
    )
    if total is not None:
        response.headers["X-Total-Count"] = str(total)
    return [ProjectResponse.model_validate(project) for project in projects]


@router.get("/shared", response_model=list[SharedProjectResponse])
def list_shared_projects(
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
) -> list[SharedProjectResponse]:
    """List projects shared with the authenticated user via membership."""
    items = project_service.list_shared_projects(db, user_id=current_user.id)
    return [SharedProjectResponse.model_validate(item) for item in items]


@router.get("/{project_id}", response_model=ProjectResponse)
def get_project(
    project_id: int,
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
) -> ProjectResponse:
    """Retrieve a project accessible to the authenticated user (viewer+)."""
    project = project_service.get_project_for_role(
        db,
        project_id=project_id,
        user_id=current_user.id,
        min_role=ProjectRole.VIEWER,
    )
    return ProjectResponse.model_validate(project)


@router.patch("/{project_id}", response_model=ProjectResponse)
def update_project(
    project_id: int,
    payload: ProjectUpdate,
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
) -> ProjectResponse:
    """Update name and/or description of an owned project."""
    project = project_service.update_project(
        db,
        project_id=project_id,
        owner_id=current_user.id,
        data=payload,
    )
    return ProjectResponse.model_validate(project)


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(
    project_id: int,
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
) -> Response:
    """Delete an owned project and its nested folders and files."""
    project_service.delete_project(db, project_id=project_id, owner_id=current_user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
