from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.folder import validate_entry_name


def _validate_language(value: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("Language cannot be blank.")
    if len(cleaned) > 64:
        raise ValueError("Language must be 64 characters or fewer.")
    return cleaned


def _validate_file_path(value: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("File path cannot be blank.")
    if len(cleaned) > 1024:
        raise ValueError("File path must be 1024 characters or fewer.")
    if "\x00" in cleaned or "\\" in cleaned or cleaned.startswith("/") or cleaned.endswith("/"):
        raise ValueError("File path must be a relative POSIX path without leading or trailing slashes.")
    segments = cleaned.split("/")
    if any(seg in {"", ".", ".."} for seg in segments):
        raise ValueError("File path contains invalid path segments.")
    return cleaned


class FileCreate(BaseModel):
    """Request payload for creating a file inside a project."""

    name: str = Field(..., min_length=1, max_length=255)
    language: str = Field(..., min_length=1, max_length=64)
    content: str | None = None
    folder_id: int | None = Field(default=None, gt=0)
    file_path: str | None = Field(default=None, min_length=1, max_length=1024)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        return validate_entry_name(value, "File name")

    @field_validator("language")
    @classmethod
    def validate_language(cls, value: str) -> str:
        return _validate_language(value)

    @field_validator("file_path")
    @classmethod
    def validate_file_path(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_file_path(value)


class FileUpdate(BaseModel):
    """Request payload for updating file metadata or content."""

    name: str | None = Field(default=None, min_length=1, max_length=255)
    language: str | None = Field(default=None, min_length=1, max_length=64)
    content: str | None = None
    expected_version: int | None = Field(default=None, ge=1)

    @model_validator(mode="before")
    @classmethod
    def reject_explicit_null_required_fields(cls, data: Any) -> Any:
        if isinstance(data, dict):
            for field_name in ("name", "language"):
                if field_name in data and data[field_name] is None:
                    raise ValueError(f"{field_name} cannot be null.")
        return data

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_entry_name(value, "File name")

    @field_validator("language")
    @classmethod
    def validate_language(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_language(value)


class FileMove(BaseModel):
    """Request payload for moving a file to another folder or project root."""

    folder_id: int | None = Field(default=None, gt=0)


class FileSummaryResponse(BaseModel):
    """File metadata returned when listing files in a project."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    file_path: str
    language: str
    version: int = 1
    project_id: int
    folder_id: int | None = None
    created_at: datetime
    updated_at: datetime


class FileResponse(FileSummaryResponse):
    """Full file details including source content."""

    content: str | None = None
