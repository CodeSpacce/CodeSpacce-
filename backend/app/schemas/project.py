from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


def _validate_project_name(value: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("Project name cannot be blank.")
    if len(cleaned) > 255:
        raise ValueError("Project name must be 255 characters or fewer.")
    return cleaned


class ProjectCreate(BaseModel):
    """Request payload for creating a new project."""

    name: str = Field(..., min_length=1, max_length=255)
    description: str | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        return _validate_project_name(value)


class ProjectUpdate(BaseModel):
    """Request payload for updating project metadata."""

    name: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = None

    @model_validator(mode="before")
    @classmethod
    def reject_explicit_null_name(cls, data: Any) -> Any:
        if isinstance(data, dict) and "name" in data and data["name"] is None:
            raise ValueError("Project name cannot be null.")
        return data

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_project_name(value)


class ProjectResponse(BaseModel):
    """Serialized project representation returned by API endpoints."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    description: str | None = None
    owner_id: int
    created_at: datetime
    updated_at: datetime


class SharedProjectResponse(BaseModel):
    """Serialized project shared with the current user via membership."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    description: str | None = None
    language: str | None = None
    file_count: int = 0
    owner_id: int
    owner_name: str | None = None
    owner_email: str | None = None
    role: Literal["viewer", "editor"]
    created_at: datetime
    updated_at: datetime
