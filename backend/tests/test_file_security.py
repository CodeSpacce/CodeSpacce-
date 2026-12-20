"""Unit tests for Phase 4 file/folder security and validation helpers."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest

from app.integrations.backend_contracts import FolderDTO
from app.services.d4_exceptions import (
    PayloadTooLargeError,
    ResourceConflictError,
    ValidationFailedError,
)
from app.services.file_security import (
    build_folder_path_map,
    enforce_folder_depth,
    enforce_project_file_quota,
    infer_language_from_path,
    is_probably_binary,
    normalize_relative_posix_path,
    sanitize_download_filename,
    validate_batch_paths,
    validate_entry_name,
    validate_utf8_text_content,
)


def _folder(fid: int, name: str, parent_id: int | None = None) -> FolderDTO:
    now = datetime.now(UTC)
    return FolderDTO(
        id=fid,
        name=name,
        project_id=1,
        parent_folder_id=parent_id,
        created_at=now,
        updated_at=now,
    )


@pytest.mark.parametrize(
    "bad_name",
    [
        "",
        "   ",
        ".",
        "..",
        "a/b",
        "a\\b",
        "bad\x00name",
        "CON",
        "nul.txt",
        "a" * 256,
    ],
)
def test_validate_entry_name_rejects_unsafe_names(bad_name: str) -> None:
    with pytest.raises(ValidationFailedError):
        validate_entry_name(bad_name)


@pytest.mark.parametrize(
    "bad_path",
    [
        "",
        "/",
        "/etc/passwd",
        "../secret.py",
        "src/../../secret.py",
        "src/./main.py",
        "src//main.py",
        "src\\main.py",
        "C:\\temp\\a.py",
        "C:a.py",
        "src/bad\x00.py",
        "src/main.py/",
        "a/" * 520,
    ],
)
def test_normalize_relative_posix_path_rejects_traversal_and_invalid(bad_path: str) -> None:
    with pytest.raises(ValidationFailedError):
        normalize_relative_posix_path(bad_path)


def test_normalize_relative_posix_path_accepts_valid_paths() -> None:
    assert normalize_relative_posix_path("  src/utils/helper.py  ") == "src/utils/helper.py"
    assert normalize_relative_posix_path("README.md") == "README.md"


def test_sanitize_download_filename() -> None:
    assert sanitize_download_filename('../../etc/"passwd";\n') == "passwd"
    assert sanitize_download_filename("..") == "download"
    assert sanitize_download_filename("CON") == "download"
    assert sanitize_download_filename("nul.txt") == "download"
    assert sanitize_download_filename("main.py") == "main.py"


def test_validate_utf8_text_content_and_binary_rejection() -> None:
    assert validate_utf8_text_content("print('hi')", max_bytes=1024) == "print('hi')"
    assert validate_utf8_text_content(None, max_bytes=1024) is None

    with pytest.raises(ValidationFailedError):
        validate_utf8_text_content("abc\x00def", max_bytes=1024)

    with pytest.raises(ValidationFailedError):
        validate_utf8_text_content(b"\xff\xfe\x00\x00", max_bytes=1024)

    with pytest.raises(PayloadTooLargeError):
        validate_utf8_text_content("a" * 200, max_bytes=100)

    assert is_probably_binary(b"\x89PNG\r\n\x1a\n\x00") is True
    assert is_probably_binary(b"hello world\n") is False


def test_folder_depth_and_cycle_detection() -> None:
    folders = [
        _folder(1, "src", None),
        _folder(2, "core", 1),
        _folder(3, "sub", 2),
    ]
    assert enforce_folder_depth(folders, parent_folder_id=None, max_depth=5) == 1
    assert enforce_folder_depth(folders, parent_folder_id=3, max_depth=5) == 4

    with pytest.raises(ValidationFailedError, match="depth"):
        enforce_folder_depth(folders, parent_folder_id=3, max_depth=3)

    cyclic = [_folder(1, "a", 2), _folder(2, "b", 1)]
    with pytest.raises(ValidationFailedError, match="Circular"):
        enforce_folder_depth(cyclic, parent_folder_id=1, max_depth=10)

    assert build_folder_path_map(folders) == {1: "src", 2: "src/core", 3: "src/core/sub"}


def test_quota_batch_duplicates_and_language_inference() -> None:
    enforce_project_file_quota(5, 5, 10)
    with pytest.raises(PayloadTooLargeError):
        enforce_project_file_quota(6, 5, 10)

    assert validate_batch_paths(["src/a.py", "tests/a.py"], max_depth=5) == [
        "src/a.py",
        "tests/a.py",
    ]
    with pytest.raises(ResourceConflictError):
        validate_batch_paths(["src/a.py", "src/a.py"], max_depth=5)

    assert infer_language_from_path("src/main.cpp") == "cpp"
    assert infer_language_from_path("unknown.xyz") == "text"
