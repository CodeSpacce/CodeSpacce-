"""Single-file download and streaming ZIP export services."""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass
import mimetypes
import tempfile
import zipfile

from app.database.config import Settings
from app.integrations.backend_contracts import (
    FileDTO,
    FolderDTO,
    ProjectRole,
    WorkspaceStoreProtocol,
)
from app.services.authorization_service import require_project_role
from app.services.d4_exceptions import PayloadTooLargeError, ResourceNotFoundError
from app.services.file_security import (
    build_folder_path_map,
    normalize_relative_posix_path,
    sanitize_download_filename,
    validate_entry_name,
    validate_utf8_text_content,
)


@dataclass(slots=True)
class DownloadPayload:
    filename: str
    media_type: str
    content_bytes: bytes


@dataclass(slots=True)
class ZipExportResult:
    filename: str
    file_count: int
    uncompressed_bytes: int
    stream: Iterator[bytes]


def _safe_media_type(filename: str) -> str:
    guessed, _encoding = mimetypes.guess_type(filename)
    if guessed and (guessed.startswith("text/") or guessed in {"application/json", "application/javascript"}):
        return f"{guessed}; charset=utf-8"
    return "text/plain; charset=utf-8"


def _iter_spooled_file(spooled: tempfile.SpooledTemporaryFile[bytes], chunk_size: int = 65536) -> Iterator[bytes]:
    try:
        spooled.seek(0)
        while True:
            chunk = spooled.read(chunk_size)
            if not chunk:
                break
            yield chunk
    finally:
        spooled.close()


def _collect_subtree_folder_ids(
    folders: list[FolderDTO],
    root_folder_id: int,
) -> set[int]:
    children_by_parent: dict[int | None, list[int]] = {}
    for folder in folders:
        children_by_parent.setdefault(folder.parent_folder_id, []).append(folder.id)

    subtree: set[int] = set()
    stack = [root_folder_id]
    while stack:
        current = stack.pop()
        if current in subtree:
            continue
        subtree.add(current)
        stack.extend(children_by_parent.get(current, []))
    return subtree


def download_single_file(
    store: WorkspaceStoreProtocol,
    *,
    project_id: int,
    file_id: int,
    user_id: int,
    settings: Settings,
) -> DownloadPayload:
    """Authorize caller and return sanitized single-file download payload."""
    require_project_role(
        store,
        project_id=project_id,
        user_id=user_id,
        min_role=ProjectRole.VIEWER,
    )
    file_obj = store.get_file(project_id, file_id)
    if file_obj is None:
        raise ResourceNotFoundError("File not found in this project.")

    safe_name = sanitize_download_filename(file_obj.name, fallback="file.txt")
    validated_text = validate_utf8_text_content(
        file_obj.content,
        max_bytes=settings.max_file_content_bytes,
        label="File content",
    )
    payload_bytes = (validated_text or "").encode("utf-8")
    return DownloadPayload(
        filename=safe_name,
        media_type=_safe_media_type(safe_name),
        content_bytes=payload_bytes,
    )


def _strip_folder_prefix(rel_path: str, strip_prefix: str | None) -> str | None:
    if strip_prefix is None:
        return rel_path
    if rel_path == strip_prefix:
        return ""
    if rel_path.startswith(f"{strip_prefix}/"):
        return rel_path[len(strip_prefix) + 1 :]
    return rel_path


def _build_zip_export(
    *,
    archive_root: str,
    files: list[FileDTO],
    folders: list[FolderDTO],
    folder_path_map: dict[int, str],
    strip_prefix: str | None,
    settings: Settings,
) -> ZipExportResult:
    if len(files) > settings.max_export_file_count:
        raise PayloadTooLargeError(
            f"Export exceeds maximum file count of {settings.max_export_file_count}."
        )

    spooled: tempfile.SpooledTemporaryFile[bytes] = tempfile.SpooledTemporaryFile(
        max_size=settings.export_spool_threshold_bytes
    )
    total_bytes = 0
    written_dirs: set[str] = set()

    try:
        with zipfile.ZipFile(spooled, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
            # Preserve empty folder hierarchy explicitly.
            for folder in sorted(folders, key=lambda f: folder_path_map[f.id]):
                rel_folder = _strip_folder_prefix(folder_path_map[folder.id], strip_prefix)
                if not rel_folder:
                    dir_entry = f"{archive_root}/"
                else:
                    dir_entry = f"{archive_root}/{normalize_relative_posix_path(rel_folder)}/"
                if dir_entry not in written_dirs:
                    zf.writestr(dir_entry, b"")
                    written_dirs.add(dir_entry)

            for file_obj in sorted(files, key=lambda f: f.file_path):
                norm_path = normalize_relative_posix_path(file_obj.file_path)
                stripped_path = _strip_folder_prefix(norm_path, strip_prefix)
                if not stripped_path:
                    stripped_path = validate_entry_name(file_obj.name, "File name")
                else:
                    stripped_path = normalize_relative_posix_path(stripped_path)

                validated_text = validate_utf8_text_content(
                    file_obj.content,
                    max_bytes=settings.max_file_content_bytes,
                    label=f"File '{norm_path}'",
                )
                file_bytes = (validated_text or "").encode("utf-8")
                total_bytes += len(file_bytes)
                if total_bytes > settings.max_export_archive_bytes:
                    raise PayloadTooLargeError(
                        f"Export exceeds maximum archive size of {settings.max_export_archive_bytes} bytes."
                    )

                arcname = f"{archive_root}/{stripped_path}"
                zf.writestr(arcname, file_bytes)
    except Exception:
        spooled.close()
        raise

    return ZipExportResult(
        filename=f"{archive_root}.zip",
        file_count=len(files),
        uncompressed_bytes=total_bytes,
        stream=_iter_spooled_file(spooled),
    )


def export_project_zip(
    store: WorkspaceStoreProtocol,
    *,
    project_id: int,
    user_id: int,
    settings: Settings,
) -> ZipExportResult:
    """Export an entire authorized project as a streaming ZIP archive."""
    project = require_project_role(
        store,
        project_id=project_id,
        user_id=user_id,
        min_role=ProjectRole.VIEWER,
    )
    folders = store.list_folders(project_id)
    files = store.load_export_files(
        project_id,
        max_files=settings.max_export_file_count,
        max_bytes=settings.max_export_archive_bytes,
    )
    folder_path_map = build_folder_path_map(folders)
    archive_root = sanitize_download_filename(project.name, fallback=f"project-{project_id}")

    return _build_zip_export(
        archive_root=archive_root,
        files=files,
        folders=folders,
        folder_path_map=folder_path_map,
        strip_prefix=None,
        settings=settings,
    )


def export_folder_zip(
    store: WorkspaceStoreProtocol,
    *,
    project_id: int,
    folder_id: int,
    user_id: int,
    settings: Settings,
) -> ZipExportResult:
    """Export a selected folder and all nested subfolders/files as a ZIP archive."""
    require_project_role(
        store,
        project_id=project_id,
        user_id=user_id,
        min_role=ProjectRole.VIEWER,
    )
    target_folder = store.get_folder(project_id, folder_id)
    if target_folder is None:
        raise ResourceNotFoundError("Folder not found in this project.")

    folders = store.list_folders(project_id)
    folder_path_map = build_folder_path_map(folders)
    subtree_ids = _collect_subtree_folder_ids(folders, folder_id)

    subtree_folders = [f for f in folders if f.id in subtree_ids]
    subtree_files = store.load_export_files(
        project_id,
        max_files=settings.max_export_file_count,
        max_bytes=settings.max_export_archive_bytes,
        folder_ids=subtree_ids,
    )
    strip_prefix = folder_path_map[folder_id]
    archive_root = sanitize_download_filename(target_folder.name, fallback=f"folder-{folder_id}")

    return _build_zip_export(
        archive_root=archive_root,
        files=subtree_files,
        folders=subtree_folders,
        folder_path_map=folder_path_map,
        strip_prefix=strip_prefix,
        settings=settings,
    )
