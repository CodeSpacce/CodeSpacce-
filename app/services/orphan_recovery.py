"""Managed execution ownership tracking and safe startup orphan recovery (SEC-05)."""

from contextlib import contextmanager
from dataclasses import dataclass
import json
import logging
import os
import stat
import subprocess
import tempfile
import threading
import time
from typing import Callable, Optional
import uuid

logger = logging.getLogger(__name__)

SERVICE_INSTANCE_ID = str(uuid.uuid4())
MANAGED_LABEL_KEY = "com.codespacce.managed"
COMPONENT_LABEL_KEY = "com.codespacce.component"
INSTANCE_LABEL_KEY = "com.codespacce.instance_id"
EXEC_ID_LABEL_KEY = "com.codespacce.exec_id"
WORKSPACE_ID_LABEL_KEY = "com.codespacce.workspace_id"
CREATED_AT_LABEL_KEY = "com.codespacce.created_at"
COMPONENT_LABEL_VALUE = "compiler-engine"

DEFAULT_ORPHAN_GRACE_SECONDS = 120.0

_registry_lock = threading.Lock()
_active_exec_ids: set[str] = set()
_active_workspace_ids: set[str] = set()


@dataclass(frozen=True)
class ActiveExecutionContext:
    """Registered identifiers for an in-flight compiler execution."""

    exec_id: str
    workspace_id: str
    created_at: int


def build_managed_labels(exec_id: str, workspace_id: str, *, created_at: Optional[int] = None) -> tuple[tuple[str, str], ...]:
    """Construct immutable Docker ownership labels for managed execution containers."""
    ts = int(time.time()) if created_at is None else int(created_at)
    return (
        (MANAGED_LABEL_KEY, "true"),
        (COMPONENT_LABEL_KEY, COMPONENT_LABEL_VALUE),
        (INSTANCE_LABEL_KEY, SERVICE_INSTANCE_ID),
        (EXEC_ID_LABEL_KEY, exec_id),
        (WORKSPACE_ID_LABEL_KEY, workspace_id),
        (CREATED_AT_LABEL_KEY, str(ts)),
    )


@contextmanager
def track_active_execution(exec_id: str, workspace_id: str):
    """Mark exec_id and workspace_id as active for the duration of an execution."""
    ctx = ActiveExecutionContext(exec_id=exec_id, workspace_id=workspace_id, created_at=int(time.time()))
    with _registry_lock:
        _active_exec_ids.add(exec_id)
        _active_workspace_ids.add(workspace_id)
    try:
        yield ctx
    finally:
        with _registry_lock:
            _active_exec_ids.discard(exec_id)
            _active_workspace_ids.discard(workspace_id)


def get_active_snapshot() -> tuple[set[str], set[str]]:
    """Return a consistent snapshot of active exec_ids and workspace_ids."""
    with _registry_lock:
        return set(_active_exec_ids), set(_active_workspace_ids)


def _default_remove_tree(path: str) -> None:
    import shutil

    def _restore(entry: str) -> None:
        try:
            if os.path.islink(entry):
                return
            mode = os.lstat(entry).st_mode
            if stat.S_ISDIR(mode):
                os.chmod(entry, 0o700)
            elif stat.S_ISREG(mode):
                os.chmod(entry, 0o600)
        except FileNotFoundError:
            pass

    def _onexc(_func, failed_path: str, exc: BaseException) -> None:
        if isinstance(exc, FileNotFoundError):
            return
        if not isinstance(exc, PermissionError):
            raise exc
        if failed_path != path:
            _restore(os.path.dirname(failed_path))
        _restore(failed_path)
        try:
            os.unlink(failed_path)
        except IsADirectoryError:
            shutil.rmtree(failed_path, onexc=_onexc)
        except PermissionError:
            if os.path.islink(failed_path) or not stat.S_ISDIR(os.lstat(failed_path).st_mode):
                raise
            shutil.rmtree(failed_path, onexc=_onexc)

    shutil.rmtree(path, onexc=_onexc)


def _parse_container_labels(raw_labels: object) -> dict[str, str]:
    if isinstance(raw_labels, dict):
        return {str(k): str(v) for k, v in raw_labels.items()}
    if not isinstance(raw_labels, str):
        return {}
    parsed: dict[str, str] = {}
    for item in raw_labels.split(","):
        if "=" not in item:
            continue
        k, v = item.split("=", 1)
        parsed[k.strip()] = v.strip()
    return parsed


def _is_not_found(stderr: str) -> bool:
    low = (stderr or "").lower()
    return "no such object" in low or "no such container" in low


def reconcile_orphans(
    *,
    workspace_root: Optional[str] = None,
    grace_seconds: float = DEFAULT_ORPHAN_GRACE_SECONDS,
    remove_tree_fn: Callable[[str], None] = _default_remove_tree,
    timeout_seconds: float = 5.0,
) -> dict[str, int]:
    """Safely inspect and clean up stale managed containers and unreferenced workspaces.

    If Docker daemon connectivity cannot be established, workspace deletion is skipped
    completely to avoid removing host directories owned by still-active containers.
    """
    summary = {
        "containers_inspected": 0,
        "containers_removed": 0,
        "containers_skipped": 0,
        "workspaces_removed": 0,
        "workspaces_skipped": 0,
        "daemon_available": 0,
    }

    try:
        ps_res = subprocess.run(
            [
                "docker",
                "ps",
                "-a",
                "--filter",
                f"label={MANAGED_LABEL_KEY}=true",
                "--filter",
                f"label={COMPONENT_LABEL_KEY}={COMPONENT_LABEL_VALUE}",
                "--format",
                "{{json .}}",
            ],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout_seconds,
        )
    except Exception:
        logger.warning("Skipping orphan recovery because Docker CLI check failed")
        return summary

    if ps_res.returncode != 0:
        logger.warning("Skipping orphan recovery because Docker daemon query failed")
        return summary

    summary["daemon_available"] = 1
    now = time.time()
    active_execs, active_workspaces = get_active_snapshot()
    live_container_workspaces: set[str] = set()

    for line in (ps_res.stdout or "").splitlines():
        raw_line = line.strip()
        if not raw_line:
            continue
        try:
            record = json.loads(raw_line)
        except json.JSONDecodeError:
            summary["containers_skipped"] += 1
            continue

        summary["containers_inspected"] += 1
        cname = str(record.get("Names") or record.get("ID") or "").strip()
        labels = _parse_container_labels(record.get("Labels"))
        exec_id = labels.get(EXEC_ID_LABEL_KEY, "")
        workspace_id = labels.get(WORKSPACE_ID_LABEL_KEY, "")
        instance_id = labels.get(INSTANCE_LABEL_KEY, "")

        if exec_id and exec_id in active_execs:
            summary["containers_skipped"] += 1
            if workspace_id:
                live_container_workspaces.add(workspace_id)
            continue

        created_ts = 0.0
        try:
            created_ts = float(labels.get(CREATED_AT_LABEL_KEY, "0"))
        except ValueError:
            created_ts = 0.0

        age = max(0.0, now - created_ts) if created_ts > 0 else grace_seconds + 1.0
        # Protect sibling/recent containers within grace window unless created by dead same instance
        if instance_id != SERVICE_INSTANCE_ID and age < grace_seconds:
            summary["containers_skipped"] += 1
            if workspace_id:
                live_container_workspaces.add(workspace_id)
            continue

        if not cname:
            summary["containers_skipped"] += 1
            continue

        try:
            rm_res = subprocess.run(
                ["docker", "rm", "-f", cname],
                stdin=subprocess.DEVNULL,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=timeout_seconds,
            )
            if rm_res.returncode == 0 or _is_not_found(rm_res.stderr):
                summary["containers_removed"] += 1
            else:
                summary["containers_skipped"] += 1
                if workspace_id:
                    live_container_workspaces.add(workspace_id)
        except Exception:
            summary["containers_skipped"] += 1
            if workspace_id:
                live_container_workspaces.add(workspace_id)

    root_dir = workspace_root or tempfile.gettempdir()
    current_uid = os.getuid() if hasattr(os, "getuid") else None
    try:
        entries = list(os.scandir(root_dir))
    except OSError:
        return summary

    for entry in entries:
        if not (
            entry.name.startswith("compiler_")
            or entry.name.startswith("compiler_build_")
            or entry.name.startswith("cidmeta_")
        ):
            continue
        if entry.is_symlink() or not entry.is_dir(follow_symlinks=False):
            continue
        if entry.name in active_workspaces or entry.name in live_container_workspaces:
            summary["workspaces_skipped"] += 1
            continue
        try:
            st = entry.stat(follow_symlinks=False)
        except OSError:
            continue
        if current_uid is not None and st.st_uid != current_uid:
            summary["workspaces_skipped"] += 1
            continue
        if (now - st.st_mtime) < grace_seconds:
            summary["workspaces_skipped"] += 1
            continue
        try:
            remove_tree_fn(entry.path)
            summary["workspaces_removed"] += 1
            logger.info("Reclaimed orphan compiler workspace (%s)", entry.name)
        except OSError as exc:
            summary["workspaces_skipped"] += 1
            logger.warning(
                "Failed to reclaim orphan compiler workspace (%s: %s)",
                entry.name,
                type(exc).__name__,
            )

    return summary
