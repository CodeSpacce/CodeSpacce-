"""Schemas for optimistic concurrency file updates."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field


class OptimisticFileUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    language: str | None = Field(default=None, min_length=1, max_length=64)
    content: str | None = None
    expected_version: int | None = Field(default=None, ge=1)
    expected_updated_at: datetime | None = None


class OptimisticFileResponse(BaseModel):
    id: int
    name: str
    file_path: str
    language: str
    content: str | None = None
    project_id: int
    folder_id: int | None = None
    version: int
    created_at: datetime
    updated_at: datetime
