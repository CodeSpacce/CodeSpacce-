"""Secure transactional GitHub repository import into CodeSpacce projects."""

from __future__ import annotations

from dataclasses import dataclass
import hashlib

from app.integrations.backend_contracts import (
    Developer4Settings,
    ProjectRole,
    WorkspaceStoreProtocol,
)
from app.services.authorization_service import require_project_role
from app.services.d4_exceptions import (
    PayloadTooLargeError,
    ResourceConflictError,
    ValidationFailedError,
)
from app.services.file_security import (
    build_folder_path_map,
    enforce_project_file_quota,
    infer_language_from_path,
    is_probably_binary,
    normalize_relative_posix_path,
    validate_entry_name,
    validate_utf8_text_content,
)
from app.services.github_client import GitHubClient, GitHubTreeEntry
from app.services.github_oauth_service import get_decrypted_user_token


@dataclass(slots=True)
class ImportedRepoResult:
    project_id: int
    repository_full_name: str
    selected_branch: str
    commit_sha: str
    imported_files: int
    skipped_files: list[str]


def hash_content(text: str | None) -> str:
    return hashlib.sha256((text or "").encode("utf-8")).hexdigest()


def _ensure_folder_hierarchy(
    store: WorkspaceStoreProtocol,
    *,
    project_id: int,
    folder_cache: dict[str, int],
    dir_path: str,
    max_depth: int,
) -> int | None:
    if not dir_path:
        return None
    if dir_path in folder_cache:
        return folder_cache[dir_path]

    segments = dir_path.split("/")
    if len(segments) > max_depth:
        raise ValidationFailedError(
            f"Folder depth ({len(segments)}) exceeds maximum allowed ({max_depth})."
        )

    parent_id: int | None = None
    running_path = ""
    for seg in segments:
        running_path = f"{running_path}/{seg}" if running_path else seg
        if running_path in folder_cache:
            parent_id = folder_cache[running_path]
            continue
        folder = store.create_folder(
            project_id=project_id,
            name=validate_entry_name(seg, "Folder name"),
            parent_folder_id=parent_id,
        )
        folder_cache[running_path] = folder.id
        parent_id = folder.id
    return parent_id


def _validate_tree_entries(
    entries: list[GitHubTreeEntry],
    *,
    truncated: bool,
    settings: Developer4Settings,
) -> tuple[list[GitHubTreeEntry], list[GitHubTreeEntry]]:
    if truncated:
        raise PayloadTooLargeError(
            "GitHub repository tree is truncated (exceeds safe import bounds)."
        )

    trees: list[GitHubTreeEntry] = []
    blobs: list[GitHubTreeEntry] = []
    total_size = 0

    for entry in entries:
        if entry.mode == "120000":
            raise ValidationFailedError(
                f"Unsafe symlink entry rejected during import: '{entry.path}'."
            )
        if entry.mode == "160000" or entry.entry_type == "commit":
            raise ValidationFailedError(
                f"Git submodule entry rejected during import: '{entry.path}'."
            )
        normalize_relative_posix_path(entry.path)
        if entry.entry_type == "tree":
            trees.append(entry)
        elif entry.entry_type == "blob":
            if entry.size > settings.max_file_content_bytes:
                raise PayloadTooLargeError(
                    f"File '{entry.path}' exceeds max size ({settings.max_file_content_bytes} bytes)."
                )
            total_size += entry.size
            if total_size > settings.github_max_import_bytes:
                raise PayloadTooLargeError(
                    f"Repository exceeds max import size ({settings.github_max_import_bytes} bytes)."
                )
            blobs.append(entry)

    if len(blobs) > settings.github_max_import_files:
        raise PayloadTooLargeError(
            f"Repository exceeds max import file count ({settings.github_max_import_files})."
        )
    return trees, blobs


def import_github_repository(
    store: WorkspaceStoreProtocol,
    client: GitHubClient,
    settings: Developer4Settings,
    *,
    user_id: int,
    owner: str,
    repo: str,
    branch: str | None = None,
    project_name: str | None = None,
    description: str | None = None,
    skip_binary_files: bool = True,
    target_project_id: int | None = None,
) -> ImportedRepoResult:
    """Import a GitHub repository/branch transactionally into a CodeSpacce project."""
    connection, token = get_decrypted_user_token(store, user_id=user_id, settings=settings)

    if target_project_id is not None:
        require_project_role(
            store,
            project_id=target_project_id,
            user_id=user_id,
            min_role=ProjectRole.OWNER,
        )
        if store.get_repository_link(target_project_id) is not None:
            raise ResourceConflictError("Target project is already linked to a GitHub repository.")
        if store.list_files(target_project_id):
            raise ResourceConflictError("Cannot import into a non-empty project.")

    repo_meta = client.get_repository(token, owner, repo)
    selected_branch = (branch or repo_meta.default_branch).strip()
    head_sha = client.get_branch_head_sha(token, repo_meta.owner, repo_meta.name, selected_branch)
    entries, truncated = client.get_tree(token, repo_meta.owner, repo_meta.name, head_sha)
    trees, blobs = _validate_tree_entries(entries, truncated=truncated, settings=settings)

    skipped_files: list[str] = []
    decoded_files: list[tuple[str, str]] = []
    total_decoded_bytes = 0

    for blob in blobs:
        norm_path = normalize_relative_posix_path(blob.path)
        raw_bytes = client.get_blob_bytes(token, repo_meta.owner, repo_meta.name, blob.sha)
        if is_probably_binary(raw_bytes):
            if skip_binary_files:
                skipped_files.append(norm_path)
                continue
            raise ValidationFailedError(f"Unsupported binary file in repository: '{norm_path}'.")

        text_content = validate_utf8_text_content(
            raw_bytes,
            max_bytes=settings.max_file_content_bytes,
            label=norm_path,
        ) or ""
        total_decoded_bytes += len(text_content.encode("utf-8"))
        if total_decoded_bytes > settings.github_max_import_bytes:
            raise PayloadTooLargeError("Repository content exceeds maximum import byte limit.")
        decoded_files.append((norm_path, text_content))

    enforce_project_file_quota(0, len(decoded_files), settings.max_project_files)

    with store.transaction():
        if target_project_id is None:
            final_name = validate_entry_name(project_name or repo_meta.name, "Project name")
            project = store.create_project(
                name=final_name,
                description=description if description is not None else repo_meta.description,
                owner_id=user_id,
            )
            project_id = project.id
        else:
            project_id = target_project_id

        folder_cache: dict[str, int] = {
            path: fid
            for fid, path in build_folder_path_map(store.list_folders(project_id)).items()
        }

        for tree_entry in sorted(trees, key=lambda t: t.path):
            norm_dir = normalize_relative_posix_path(tree_entry.path)
            _ensure_folder_hierarchy(
                store,
                project_id=project_id,
                folder_cache=folder_cache,
                dir_path=norm_dir,
                max_depth=settings.max_folder_depth,
            )

        file_hashes: dict[str, str] = {}
        for norm_path, text_content in decoded_files:
            if "/" in norm_path:
                dir_path, filename = norm_path.rsplit("/", 1)
                folder_id = _ensure_folder_hierarchy(
                    store,
                    project_id=project_id,
                    folder_cache=folder_cache,
                    dir_path=dir_path,
                    max_depth=settings.max_folder_depth,
                )
            else:
                filename = norm_path
                folder_id = None

            store.create_file(
                project_id=project_id,
                folder_id=folder_id,
                name=validate_entry_name(filename, "File name"),
                file_path=norm_path,
                language=infer_language_from_path(norm_path),
                content=text_content,
            )
            file_hashes[norm_path] = hash_content(text_content)

        store.upsert_repository_link(
            project_id=project_id,
            github_connection_id=connection.id,
            repository_id=repo_meta.id,
            repository_full_name=repo_meta.full_name,
            default_branch=repo_meta.default_branch,
            selected_branch=selected_branch,
            last_synced_sha=head_sha,
            sync_metadata={"file_hashes": file_hashes},
        )

    return ImportedRepoResult(
        project_id=project_id,
        repository_full_name=repo_meta.full_name,
        selected_branch=selected_branch,
        commit_sha=head_sha,
        imported_files=len(decoded_files),
        skipped_files=skipped_files,
    )
