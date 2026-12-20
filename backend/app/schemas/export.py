"""Metadata types for file downloads and ZIP exports."""

from __future__ import annotations

from pydantic import BaseModel


class ExportManifestSummary(BaseModel):
    """Summary metadata describing an archive export."""

    project_id: int
    folder_id: int | None = None
    filename: str
    file_count: int
    uncompressed_bytes: int
