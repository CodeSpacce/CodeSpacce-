from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


def validate_entry_name(value: str, label: str) -> str:
    """Validate a single file or folder name (no slashes, traversal, or null bytes)."""
    cleaned = value.strip()
    if not cleaned:
        raise ValueError(f"{label} cannot be blank.")
    if len(cleaned) > 255:
        raise ValueError(f"{label} must be 255 characters or fewer.")
    if "\x00" in cleaned or "/" in cleaned or "\\" in cleaned:
        raise ValueError(f"{label} cannot contain path separators or null bytes.")
    if cleaned in {".", ".."}:
        raise ValueError(f"{label} cannot be '.' or '..'.")
    return cleaned


class FolderCreate(BaseModel):
    """Request payload for creating a folder inside a project."""

    name: str = Field(..., min_length=1, max_length=255)
    parent_folder_id: int | None = Field(default=None, gt=0)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        return validate_entry_name(value, "Folder name")


class FolderUpdate(BaseModel):
    """Request payload for renaming or moving a folder."""

    name: str | None = Field(default=None, min_length=1, max_length=255)
    parent_folder_id: int | None = Field(default=None, gt=0)

    @model_validator(mode="before")
    @classmethod
    def reject_explicit_null_name(cls, data: Any) -> Any:
        if isinstance(data, dict) and "name" in data and data["name"] is None:
            raise ValueError("Folder name cannot be null.")
        return data

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_entry_name(value, "Folder name")


class FolderResponse(BaseModel):
    """Serialized folder representation returned by API endpoints."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    project_id: int
    parent_folder_id: int | None = None
    created_at: datetime
    updated_at: datetime
