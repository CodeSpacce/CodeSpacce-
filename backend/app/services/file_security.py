"""Path, filename, binary-content, and size/depth validation helpers.

All paths are strictly virtual POSIX paths scoped inside a project. No user
input is ever joined against server filesystem directories.
"""

from __future__ import annotations

import os
import posixpath
import re
from typing import Iterable

from app.integrations.backend_contracts import FolderDTO
from app.services.d4_exceptions import (
    PayloadTooLargeError,
    ResourceConflictError,
    ValidationFailedError,
)

# Windows reserved device names that break cross-platform ZIP extraction.
_WINDOWS_RESERVED_NAMES = frozenset(
    {
        "CON",
        "PRN",
        "AUX",
        "NUL",
        *(f"COM{i}" for i in range(1, 10)),
        *(f"LPT{i}" for i in range(1, 10)),
    }
)
_CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]")

LANGUAGE_BY_EXTENSION: dict[str, str] = {
    ".py": "python",
    ".c": "c",
    ".h": "c",
    ".cpp": "cpp",
    ".cc": "cpp",
    ".cxx": "cpp",
    ".hpp": "cpp",
    ".java": "java",
    ".js": "javascript",
    ".mjs": "javascript",
    ".ts": "typescript",
    ".tsx": "typescript",
    ".html": "html",
    ".htm": "html",
    ".css": "css",
    ".json": "json",
    ".md": "markdown",
    ".txt": "text",
    ".yml": "yaml",
    ".yaml": "yaml",
    ".sh": "shell",
}


def validate_entry_name(value: str, label: str = "Entry name") -> str:
    """Validate a single file or folder name without slashes, traversal, or control chars."""
    if not isinstance(value, str):
        raise ValidationFailedError(f"{label} must be a string.")
    cleaned = value.strip()
    if not cleaned:
        raise ValidationFailedError(f"{label} cannot be blank.")
    if len(cleaned) > 255:
        raise ValidationFailedError(f"{label} must be 255 characters or fewer.")
    if _CONTROL_CHARS_RE.search(cleaned) or "/" in cleaned or "\\" in cleaned:
        raise ValidationFailedError(
            f"{label} cannot contain path separators or control characters."
        )
    if cleaned in {".", ".."}:
        raise ValidationFailedError(f"{label} cannot be '.' or '..'.")
    stem = cleaned.split(".", 1)[0].upper()
    if stem in _WINDOWS_RESERVED_NAMES:
        raise ValidationFailedError(f"{label} uses a reserved filename '{cleaned}'.")
    return cleaned


def normalize_relative_posix_path(raw_path: str) -> str:
    """Validate and normalize a project-relative POSIX path, rejecting traversal."""
    if not isinstance(raw_path, str):
        raise ValidationFailedError("Path must be a string.")
    cleaned = raw_path.strip()
    if not cleaned:
        raise ValidationFailedError("Path cannot be blank.")
    if len(cleaned) > 1024:
        raise ValidationFailedError("File path must be 1024 characters or fewer.")
    if _CONTROL_CHARS_RE.search(cleaned) or "\\" in cleaned:
        raise ValidationFailedError("Path contains invalid characters or backslashes.")
    if cleaned.startswith("/") or cleaned.endswith("/"):
        raise ValidationFailedError("Path must be relative without leading or trailing slashes.")
    if re.match(r"^[A-Za-z]:", cleaned):
        raise ValidationFailedError("Drive-letter paths are not allowed.")

    segments = cleaned.split("/")
    validated_segments: list[str] = []
    for seg in segments:
        if seg in {"", ".", ".."}:
            raise ValidationFailedError("Path contains invalid or traversal segments.")
        validated_segments.append(validate_entry_name(seg, "Path segment"))

    normalized = posixpath.join(*validated_segments)
    if len(normalized) > 1024:
        raise ValidationFailedError("Normalized file path exceeds 1024 characters.")
    return normalized


def sanitize_download_filename(raw_name: str, fallback: str = "download") -> str:
    """Produce a safe single-segment filename for Content-Disposition headers."""
    base = raw_name.replace("\\", "/").split("/")[-1].strip()
    base = _CONTROL_CHARS_RE.sub("", base).replace('"', "").replace(";", "")
    if not base or base in {".", ".."}:
        return fallback
    stem = base.split(".", 1)[0].upper()
    if stem in _WINDOWS_RESERVED_NAMES:
        return fallback
    return base[:180]


def validate_utf8_text_content(
    content: str | bytes | None,
    *,
    max_bytes: int,
    label: str = "File content",
) -> str | None:
    """Enforce UTF-8 text-only storage and per-file byte limit."""
    if content is None:
        return None
    if isinstance(content, bytes):
        if b"\x00" in content:
            raise ValidationFailedError(f"{label} appears to be binary (null byte detected).")
        if len(content) > max_bytes:
            raise PayloadTooLargeError(
                f"{label} exceeds maximum allowed size of {max_bytes} bytes."
            )
        try:
            text = content.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise ValidationFailedError(f"{label} must be valid UTF-8 text.") from exc
    else:
        if "\x00" in content:
            raise ValidationFailedError(f"{label} cannot contain null bytes.")
        encoded = content.encode("utf-8")
        if len(encoded) > max_bytes:
            raise PayloadTooLargeError(
                f"{label} exceeds maximum allowed size of {max_bytes} bytes."
            )
        text = content
    return text


def is_probably_binary(raw_bytes: bytes) -> bool:
    """Heuristic check rejecting null bytes or invalid UTF-8 payloads."""
    if b"\x00" in raw_bytes:
        return True
    try:
        raw_bytes.decode("utf-8")
        return False
    except UnicodeDecodeError:
        return True


def infer_language_from_path(file_path: str) -> str:
    """Infer CodeSpacce language identifier from filename extension."""
    _, ext = os.path.splitext(file_path.lower())
    return LANGUAGE_BY_EXTENSION.get(ext, "text")


def enforce_folder_depth(
    folders: Iterable[FolderDTO],
    *,
    parent_folder_id: int | None,
    max_depth: int,
) -> int:
    """Compute new folder depth and enforce ``max_depth`` and cycle protection."""
    if parent_folder_id is None:
        depth = 1
        if depth > max_depth:
            raise ValidationFailedError(f"Folder depth exceeds maximum of {max_depth}.")
        return depth

    by_id = {f.id: f for f in folders}
    depth = 1
    visited: set[int] = set()
    current_id: int | None = parent_folder_id
    while current_id is not None:
        if current_id in visited:
            raise ValidationFailedError("Circular folder hierarchy detected.")
        visited.add(current_id)
        folder = by_id.get(current_id)
        if folder is None:
            raise ValidationFailedError("Parent folder does not belong to this project.")
        depth += 1
        if depth > max_depth:
            raise ValidationFailedError(f"Folder depth exceeds maximum of {max_depth}.")
        current_id = folder.parent_folder_id
    return depth


def enforce_project_file_quota(existing_count: int, adding_count: int, max_files: int) -> None:
    """Enforce maximum number of files per project."""
    if existing_count + adding_count > max_files:
        raise PayloadTooLargeError(
            f"Project file limit ({max_files}) exceeded."
        )


def validate_batch_paths(paths: Iterable[str], *, max_depth: int) -> list[str]:
    """Normalize a batch of project paths and reject case-sensitive duplicates."""
    seen: set[str] = set()
    normalized_list: list[str] = []
    for raw in paths:
        norm = normalize_relative_posix_path(raw)
        depth = norm.count("/")  # folder depth = directory segments count
        if depth > max_depth:
            raise ValidationFailedError(
                f"Path '{norm}' exceeds maximum folder depth of {max_depth}."
            )
        if norm in seen:
            raise ResourceConflictError(f"Duplicate path in batch: '{norm}'.")
        seen.add(norm)
        normalized_list.append(norm)
    return normalized_list


def build_folder_path_map(folders: Iterable[FolderDTO]) -> dict[int, str]:
    """Resolve ``{folder_id: 'a/b'}`` for all folders in a project safely."""
    by_id = {f.id: f for f in folders}
    cache: dict[int, str] = {}

    def _resolve(folder_id: int, stack: set[int]) -> str:
        if folder_id in cache:
            return cache[folder_id]
        if folder_id in stack:
            raise ValidationFailedError("Circular folder hierarchy detected.")
        folder = by_id.get(folder_id)
        if folder is None:
            raise ValidationFailedError("Broken folder parent reference detected.")
        stack.add(folder_id)
        safe_name = validate_entry_name(folder.name, "Folder name")
        if folder.parent_folder_id is None:
            path = safe_name
        else:
            parent_path = _resolve(folder.parent_folder_id, stack)
            path = f"{parent_path}/{safe_name}"
        stack.remove(folder_id)
        cache[folder_id] = path
        return path

    for fid in by_id:
        _resolve(fid, set())
    return cache
