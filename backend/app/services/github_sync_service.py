"""GitHub commit/push, sync status, and idempotent pull/conflict detection."""

from __future__ import annotations

from dataclasses import dataclass

from app.database.config import Settings
from app.integrations.backend_contracts import (
    FileDTO,
    ProjectRole,
    RepositoryLinkDTO,
    WorkspaceStoreProtocol,
)
from app.services.authorization_service import require_project_role
from app.services.d4_exceptions import ResourceConflictError, ResourceNotFoundError, ValidationFailedError
from app.services.file_security import (
    build_folder_path_map,
    enforce_project_file_quota,
    infer_language_from_path,
    is_probably_binary,
    normalize_relative_posix_path,
    validate_entry_name,
    validate_utf8_text_content,
)
from app.services.github_client import GitHubClient
from app.services.github_import_service import (
    _ensure_folder_hierarchy,
    _validate_tree_entries,
    hash_content,
)
from app.services.github_oauth_service import get_decrypted_user_token


@dataclass(slots=True)
class PushResult:
    repository_full_name: str
    branch: str
    previous_sha: str | None
    commit_sha: str
    files_committed: int


@dataclass(slots=True)
class SyncStatusResult:
    repository_full_name: str
    branch: str
    last_synced_sha: str | None
    remote_head_sha: str
    remote_changed: bool
    local_changed_paths: list[str]
    in_sync: bool


@dataclass(slots=True)
class PullResult:
    repository_full_name: str
    branch: str
    previous_sha: str | None
    commit_sha: str
    added_files: int
    updated_files: int
    deleted_files: int
    skipped_files: list[str]


def _require_repo_link(store: WorkspaceStoreProtocol, project_id: int) -> tuple[RepositoryLinkDTO, str, str]:
    link = store.get_repository_link(project_id)
    if link is None:
        raise ResourceNotFoundError("Project is not linked to a GitHub repository.")
    if "/" not in link.repository_full_name:
        raise ValidationFailedError("Invalid linked repository name.")
    owner, repo = link.repository_full_name.split("/", 1)
    return link, owner, repo


def _compute_local_changed_paths(
    files: list[FileDTO],
    baseline_hashes: dict[str, str],
) -> list[str]:
    current_map = {f.file_path: hash_content(f.content) for f in files}
    changed: list[str] = []
    for path, current_hash in current_map.items():
        if baseline_hashes.get(path) != current_hash:
            changed.append(path)
    for path in baseline_hashes:
        if path not in current_map:
            changed.append(path)
    return sorted(changed)


def _resolve_expected_branch_sha(link: RepositoryLinkDTO, branch: str) -> str | None:
    raw_shas = link.sync_metadata.get("branch_shas")
    if isinstance(raw_shas, dict) and branch in raw_shas:
        tracked = raw_shas.get(branch)
        return str(tracked) if isinstance(tracked, str) else None
    if branch == link.selected_branch:
        return link.last_synced_sha
    return None


def _build_sync_metadata(
    link: RepositoryLinkDTO,
    *,
    file_hashes: dict[str, str],
    branch: str,
    commit_sha: str,
) -> dict[str, object]:
    raw_shas = link.sync_metadata.get("branch_shas")
    branch_shas: dict[str, str] = {}
    if isinstance(raw_shas, dict):
        for key, value in raw_shas.items():
            if isinstance(key, str) and isinstance(value, str):
                branch_shas[key] = value
    if link.selected_branch and link.last_synced_sha and link.selected_branch not in branch_shas:
        branch_shas[link.selected_branch] = link.last_synced_sha
    branch_shas[branch] = commit_sha
    return {
        "file_hashes": file_hashes,
        "branch_shas": branch_shas,
    }


def push_project_to_github(
    store: WorkspaceStoreProtocol,
    client: GitHubClient,
    settings: Settings,
    *,
    project_id: int,
    user_id: int,
    commit_message: str,
    branch: str | None = None,
) -> PushResult:
    """Commit local project files and push to GitHub using Git Data API."""
    require_project_role(store, project_id=project_id, user_id=user_id, min_role=ProjectRole.OWNER)
    connection, token = get_decrypted_user_token(store, user_id=user_id, settings=settings)
    link, owner, repo = _require_repo_link(store, project_id)

    target_branch = (branch or link.selected_branch).strip()
    remote_head_sha = client.get_branch_head_sha(token, owner, repo, target_branch)
    expected_sha = _resolve_expected_branch_sha(link, target_branch)

    if expected_sha is not None and remote_head_sha != expected_sha:
        raise ResourceConflictError(
            "Remote branch has new commits (non-fast-forward). Pull before pushing.",
            details={
                "expected_sha": expected_sha,
                "remote_head_sha": remote_head_sha,
            },
        )

    files = store.list_files(project_id)
    baseline_hashes = dict(link.sync_metadata.get("file_hashes", {}))
    changed_paths = _compute_local_changed_paths(files, baseline_hashes)
    if not changed_paths and expected_sha is not None:
        return PushResult(
            repository_full_name=link.repository_full_name,
            branch=target_branch,
            previous_sha=expected_sha,
            commit_sha=remote_head_sha,
            files_committed=0,
        )

    if not files:
        raise ValidationFailedError("Cannot create an empty GitHub tree with zero files.")

    tree_entries: list[dict[str, str]] = []
    new_hashes: dict[str, str] = {}
    for file_obj in files:
        norm_path = normalize_relative_posix_path(file_obj.file_path)
        text = validate_utf8_text_content(
            file_obj.content,
            max_bytes=settings.max_file_content_bytes,
            label=norm_path,
        ) or ""
        blob_sha = client.create_blob(token, owner, repo, text.encode("utf-8"))
        tree_entries.append(
            {
                "path": norm_path,
                "mode": "100644",
                "type": "blob",
                "sha": blob_sha,
            }
        )
        new_hashes[norm_path] = hash_content(text)

    tree_sha = client.create_tree(token, owner, repo, tree_entries)
    new_commit_sha = client.create_commit(
        token,
        owner,
        repo,
        message=commit_message,
        tree_sha=tree_sha,
        parents=[remote_head_sha],
    )
    client.update_ref(token, owner, repo, branch=target_branch, commit_sha=new_commit_sha)

    with store.transaction():
        store.upsert_repository_link(
            project_id=project_id,
            github_connection_id=connection.id,
            repository_id=link.repository_id,
            repository_full_name=link.repository_full_name,
            default_branch=link.default_branch,
            selected_branch=target_branch,
            last_synced_sha=new_commit_sha,
            sync_metadata=_build_sync_metadata(
                link,
                file_hashes=new_hashes,
                branch=target_branch,
                commit_sha=new_commit_sha,
            ),
        )

    return PushResult(
        repository_full_name=link.repository_full_name,
        branch=target_branch,
        previous_sha=remote_head_sha,
        commit_sha=new_commit_sha,
        files_committed=len(changed_paths) or len(files),
    )


def get_sync_status(
    store: WorkspaceStoreProtocol,
    client: GitHubClient,
    settings: Settings,
    *,
    project_id: int,
    user_id: int,
) -> SyncStatusResult:
    """Compare remote branch HEAD and local project changes without mutating state."""
    require_project_role(store, project_id=project_id, user_id=user_id, min_role=ProjectRole.OWNER)
    _connection, token = get_decrypted_user_token(store, user_id=user_id, settings=settings)
    link, owner, repo = _require_repo_link(store, project_id)

    remote_head_sha = client.get_branch_head_sha(token, owner, repo, link.selected_branch)
    files = store.list_files(project_id)
    baseline_hashes = dict(link.sync_metadata.get("file_hashes", {}))
    local_changed = _compute_local_changed_paths(files, baseline_hashes)
    remote_changed = link.last_synced_sha != remote_head_sha

    return SyncStatusResult(
        repository_full_name=link.repository_full_name,
        branch=link.selected_branch,
        last_synced_sha=link.last_synced_sha,
        remote_head_sha=remote_head_sha,
        remote_changed=remote_changed,
        local_changed_paths=local_changed,
        in_sync=not remote_changed and not local_changed,
    )


def pull_from_github(
    store: WorkspaceStoreProtocol,
    client: GitHubClient,
    settings: Settings,
    *,
    project_id: int,
    user_id: int,
) -> PullResult:
    """Idempotently pull remote changes when free of divergent local conflicts."""
    require_project_role(store, project_id=project_id, user_id=user_id, min_role=ProjectRole.OWNER)
    connection, token = get_decrypted_user_token(store, user_id=user_id, settings=settings)
    link, owner, repo = _require_repo_link(store, project_id)

    remote_head_sha = client.get_branch_head_sha(token, owner, repo, link.selected_branch)
    if link.last_synced_sha == remote_head_sha:
        return PullResult(
            repository_full_name=link.repository_full_name,
            branch=link.selected_branch,
            previous_sha=link.last_synced_sha,
            commit_sha=remote_head_sha,
            added_files=0,
            updated_files=0,
            deleted_files=0,
            skipped_files=[],
        )

    entries, truncated = client.get_tree(token, owner, repo, remote_head_sha)
    _trees, blobs = _validate_tree_entries(entries, truncated=truncated, settings=settings)

    remote_texts: dict[str, str] = {}
    skipped_files: list[str] = []
    for blob in blobs:
        norm_path = normalize_relative_posix_path(blob.path)
        raw_bytes = client.get_blob_bytes(token, owner, repo, blob.sha)
        if is_probably_binary(raw_bytes):
            skipped_files.append(norm_path)
            continue
        remote_texts[norm_path] = (
            validate_utf8_text_content(
                raw_bytes,
                max_bytes=settings.max_file_content_bytes,
                label=norm_path,
            )
            or ""
        )

    local_files = {f.file_path: f for f in store.list_files(project_id)}
    baseline_hashes = dict(link.sync_metadata.get("file_hashes", {}))
    all_paths = set(local_files.keys()) | set(remote_texts.keys()) | set(baseline_hashes.keys())

    conflicts: list[str] = []
    to_add: list[tuple[str, str]] = []
    to_update: list[tuple[FileDTO, str]] = []
    to_delete: list[FileDTO] = []

    for path in sorted(all_paths):
        base_hash = baseline_hashes.get(path)
        local_obj = local_files.get(path)
        local_hash = hash_content(local_obj.content) if local_obj is not None else None
        remote_content = remote_texts.get(path)
        remote_hash = hash_content(remote_content) if remote_content is not None else None

        local_modified = local_hash != base_hash
        remote_modified = remote_hash != base_hash

        if local_modified and remote_modified and local_hash != remote_hash:
            conflicts.append(path)
            continue

        if remote_modified:
            if remote_content is None and local_obj is not None:
                to_delete.append(local_obj)
            elif remote_content is not None and local_obj is None:
                to_add.append((path, remote_content))
            elif remote_content is not None and local_obj is not None:
                to_update.append((local_obj, remote_content))

    if conflicts:
        raise ResourceConflictError(
            "Pull aborted due to divergent local and remote modifications.",
            details={"conflicting_paths": conflicts},
        )

    enforce_project_file_quota(0, len(remote_texts), settings.max_project_files)

    with store.transaction():
        folder_cache: dict[str, int] = {
            path: fid
            for fid, path in build_folder_path_map(store.list_folders(project_id)).items()
        }

        for del_file in to_delete:
            store.delete_file(project_id, del_file.id)

        for upd_file, new_text in to_update:
            store.update_file(
                project_id=project_id,
                file_id=upd_file.id,
                content=new_text,
                update_content=True,
                expected_version=upd_file.version,
            )

        for add_path, new_text in to_add:
            if "/" in add_path:
                dir_path, filename = add_path.rsplit("/", 1)
                folder_id = _ensure_folder_hierarchy(
                    store,
                    project_id=project_id,
                    folder_cache=folder_cache,
                    dir_path=dir_path,
                    max_depth=settings.max_folder_depth,
                )
            else:
                filename = add_path
                folder_id = None
            store.create_file(
                project_id=project_id,
                folder_id=folder_id,
                name=validate_entry_name(filename, "File name"),
                file_path=add_path,
                language=infer_language_from_path(add_path),
                content=new_text,
            )

        new_hashes = {path: hash_content(text) for path, text in remote_texts.items()}
        store.upsert_repository_link(
            project_id=project_id,
            github_connection_id=connection.id,
            repository_id=link.repository_id,
            repository_full_name=link.repository_full_name,
            default_branch=link.default_branch,
            selected_branch=link.selected_branch,
            last_synced_sha=remote_head_sha,
            sync_metadata=_build_sync_metadata(
                link,
                file_hashes=new_hashes,
                branch=link.selected_branch,
                commit_sha=remote_head_sha,
            ),
        )

    return PullResult(
        repository_full_name=link.repository_full_name,
        branch=link.selected_branch,
        previous_sha=link.last_synced_sha,
        commit_sha=remote_head_sha,
        added_files=len(to_add),
        updated_files=len(to_update),
        deleted_files=len(to_delete),
        skipped_files=skipped_files,
    )
