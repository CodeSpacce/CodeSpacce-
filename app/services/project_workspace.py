"""Secure multi-file project validation and host workspace materialization."""

from dataclasses import dataclass, field
import json
import os
import posixpath
import re
import stat
from typing import Optional
import unicodedata

from app.services.languages import LanguageSpec

MAX_PROJECT_FILES = 32
MAX_PROJECT_FILE_BYTES = 1_048_576
MAX_PROJECT_BYTES = 4_194_304
MAX_PROJECT_PATH_BYTES = 240
MAX_PROJECT_DIRECTORY_DEPTH = 5

BUILD_DIR_NAME = "__codespacce_build__"

_RESERVED_SEGMENTS = frozenset({
    BUILD_DIR_NAME,
    ".git",
    ".hg",
    ".svn",
})

_DOS_DEVICE_NAMES = frozenset({
    "con", "prn", "aux", "nul",
    *(f"com{i}" for i in range(1, 10)),
    *(f"lpt{i}" for i in range(1, 10)),
})

_WINDOWS_DRIVE_RE = re.compile(r"^[A-Za-z]:")
_JAVA_IDENT_RE = re.compile(r"^[A-Za-z_$][A-Za-z0-9_$]*$")
_JAVA_PACKAGE_RE = re.compile(r"(?m)^\s*package\s+([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\s*;")
_JAVA_PUBLIC_CLASS_RE = re.compile(r"\bpublic\s+(?:(?:final|abstract|sealed|non-sealed)\s+)*class\s+([A-Za-z_$][A-Za-z0-9_$]*)\b")
_GO_MODULE_RE = re.compile(r"^[A-Za-z0-9._~-]+(?:/[A-Za-z0-9._~-]+)*$")
_GO_DIRECTIVE_RE = re.compile(r"^go\s+1\.\d+(?:\.\d+)?$")

_C_SOURCE_EXTS = (".c",)
_C_ALL_EXTS = (".c", ".h")
_CPP_SOURCE_EXTS = (".cpp", ".cc", ".cxx")
_CPP_ALL_EXTS = (".cpp", ".cc", ".cxx", ".h", ".hpp", ".hh", ".hxx")
_JS_ENTRY_EXTS = (".js", ".mjs", ".cjs")
_JS_ALL_EXTS = (".js", ".mjs", ".cjs", ".json")


@dataclass(frozen=True)
class ValidatedProjectFile:
    """Immutable validated source file metadata and content."""

    path: str
    content: str
    utf8_bytes: int


@dataclass(frozen=True)
class ValidatedProject:
    """Immutable validated multi-file project ready for sandbox execution."""

    language_id: str
    entry_point: str
    files: tuple[ValidatedProjectFile, ...]
    total_bytes: int
    java_main_class: Optional[str] = None
    go_use_module: bool = False


def portable_comparison_key(value: str) -> str:
    """Compute a canonical portable comparison key (NFC -> casefold -> NFC).

    This deterministically detects exact duplicates, ASCII/Unicode case
    collisions, and NFC/NFD canonical equivalents without rewriting submitted
    filenames. It does not guarantee universal filesystem portability or defend
    against visually similar Unicode homoglyphs/confusables.
    """
    return unicodedata.normalize(
        "NFC",
        unicodedata.normalize("NFC", value).casefold(),
    )


@dataclass
class _PathNode:
    """Path-component trie node tracking original spelling and file/dir role."""

    original_name: str
    is_file: bool
    children: dict[str, "_PathNode"] = field(default_factory=dict)


def _encode_utf8_strict(value: str, label: str) -> bytes:
    try:
        return value.encode("utf-8", errors="strict")
    except UnicodeEncodeError as exc:
        raise ValueError(f"{label} contains invalid Unicode characters") from exc


def validate_relative_path(path: str) -> str:
    """Validate and enforce portable relative POSIX paths without silent rewriting."""
    if not isinstance(path, str) or not path or not path.strip():
        raise ValueError("File path cannot be empty")
    if path != path.strip():
        raise ValueError("File path cannot have leading or trailing whitespace")
    if "\x00" in path:
        raise ValueError("File path cannot contain NUL bytes")
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in path):
        raise ValueError("File path cannot contain control characters")

    _encode_utf8_strict(path, "File path")
    if len(path.encode("utf-8")) > MAX_PROJECT_PATH_BYTES:
        raise ValueError(
            f"File path exceeds maximum length of {MAX_PROJECT_PATH_BYTES} UTF-8 bytes"
        )

    if "\\" in path:
        raise ValueError("File path cannot contain backslashes")
    if path.startswith("//"):
        raise ValueError("UNC paths are not allowed")
    if _WINDOWS_DRIVE_RE.match(path):
        raise ValueError("Windows drive-qualified paths are not allowed")
    if path.startswith("/"):
        raise ValueError("Absolute file paths are not allowed")
    if path.endswith("/"):
        raise ValueError("File path cannot end with a path separator")

    segments = path.split("/")
    if any(seg == "" for seg in segments):
        raise ValueError("File path cannot contain empty segments")
    if len(segments) - 1 > MAX_PROJECT_DIRECTORY_DEPTH:
        raise ValueError(
            f"Directory depth exceeds maximum of {MAX_PROJECT_DIRECTORY_DEPTH}"
        )

    for seg in segments:
        if seg in (".", ".."):
            raise ValueError("Dot and parent-directory path segments are not allowed")
        if seg.startswith("-"):
            raise ValueError("Path segments cannot begin with '-'")
        portable_seg = portable_comparison_key(seg)
        if portable_seg in _RESERVED_SEGMENTS:
            raise ValueError(f"Reserved path segment is not allowed: {seg}")
        stem = portable_seg.split(".", 1)[0]
        if stem in _DOS_DEVICE_NAMES:
            raise ValueError(f"Reserved device filename is not allowed: {seg}")
        if seg.endswith(".") or seg.endswith(" "):
            raise ValueError("Path segments cannot end with '.' or whitespace")

    return path


def validate_project_submission(
    entry_point: str,
    raw_files: list[tuple[str, str]],
) -> tuple[list[ValidatedProjectFile], str, int]:
    """Validate project limits, paths, duplicates, collisions, and entry_point match."""
    if not raw_files:
        raise ValueError("Multi-file project must include at least one file")
    if len(raw_files) > MAX_PROJECT_FILES:
        raise ValueError(
            f"Project exceeds maximum file count of {MAX_PROJECT_FILES}"
        )

    norm_entry = validate_relative_path(entry_point)

    validated_files: list[ValidatedProjectFile] = []
    exact_paths: set[str] = set()
    root_node = _PathNode(original_name="", is_file=False)
    total_bytes = 0

    for raw_path, raw_content in raw_files:
        rel_path = validate_relative_path(raw_path)
        if not isinstance(raw_content, str):
            raise ValueError("File content must be a text string")
        encoded = _encode_utf8_strict(raw_content, f"File '{rel_path}'")
        byte_len = len(encoded)
        if byte_len > MAX_PROJECT_FILE_BYTES:
            raise ValueError(
                f"File '{rel_path}' exceeds maximum size of {MAX_PROJECT_FILE_BYTES} UTF-8 bytes"
            )
        total_bytes += byte_len
        if total_bytes > MAX_PROJECT_BYTES:
            raise ValueError(
                f"Total project size exceeds maximum of {MAX_PROJECT_BYTES} UTF-8 bytes"
            )

        if rel_path in exact_paths:
            raise ValueError(f"Duplicate file path: '{rel_path}'")
        exact_paths.add(rel_path)

        segments = rel_path.split("/")
        cur = root_node
        for dir_seg in segments[:-1]:
            dir_key = portable_comparison_key(dir_seg)
            existing = cur.children.get(dir_key)
            if existing is None:
                existing = _PathNode(original_name=dir_seg, is_file=False)
                cur.children[dir_key] = existing
            else:
                if existing.is_file:
                    raise ValueError(
                        f"File/directory path collision at '{rel_path}' (conflicts with file '{existing.original_name}')"
                    )
                if existing.original_name != dir_seg:
                    raise ValueError(
                        f"Directory case or Unicode collision between '{existing.original_name}' and '{dir_seg}' in '{rel_path}'"
                    )
            cur = existing

        leaf_seg = segments[-1]
        leaf_key = portable_comparison_key(leaf_seg)
        existing_leaf = cur.children.get(leaf_key)
        if existing_leaf is not None:
            if not existing_leaf.is_file:
                raise ValueError(
                    f"File/directory path collision at '{rel_path}' (conflicts with directory '{existing_leaf.original_name}')"
                )
            raise ValueError(
                f"Case or Unicode collision between '{existing_leaf.original_name}' and '{leaf_seg}' at '{rel_path}'"
            )
        cur.children[leaf_key] = _PathNode(original_name=leaf_seg, is_file=True)

        validated_files.append(
            ValidatedProjectFile(path=rel_path, content=raw_content, utf8_bytes=byte_len)
        )

    if norm_entry not in exact_paths:
        raise ValueError(
            f"entry_point '{norm_entry}' does not match any submitted file"
        )

    return validated_files, norm_entry, total_bytes


def _strip_java_comments_and_literals(source: str) -> str:
    """Strip Java comments and literal contents while preserving top-level structure."""
    out: list[str] = []
    i = 0
    n = len(source)
    while i < n:
        ch = source[i]
        if source.startswith('"""', i):
            out.append('""')
            i += 3
            while i < n:
                if source[i] == "\\":
                    i += 2
                    continue
                if source.startswith('"""', i):
                    i += 3
                    break
                if source[i] == "\n":
                    out.append("\n")
                i += 1
            continue
        if ch in ('"', "'"):
            quote = ch
            out.append(quote)
            i += 1
            while i < n:
                cur = source[i]
                if cur == "\\":
                    i += 2
                    continue
                if cur == quote:
                    i += 1
                    break
                if cur == "\n":
                    out.append("\n")
                    i += 1
                    break
                i += 1
            out.append(quote)
            continue
        if source.startswith("//", i):
            i += 2
            while i < n and source[i] != "\n":
                i += 1
            continue
        if source.startswith("/*", i):
            i += 2
            out.append(" ")
            while i < n:
                if source.startswith("*/", i):
                    i += 2
                    break
                if source[i] == "\n":
                    out.append("\n")
                i += 1
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def _parse_java_entry_class(entry_file: ValidatedProjectFile) -> str:
    """Resolve the fully qualified Java main class and validate entry consistency."""
    filename = posixpath.basename(entry_file.path)
    stem = filename[:-5]  # strip .java
    if not _JAVA_IDENT_RE.match(stem):
        raise ValueError(f"Java entry_point filename '{filename}' is not a valid class identifier")

    cleaned = _strip_java_comments_and_literals(entry_file.content)

    packages = _JAVA_PACKAGE_RE.findall(cleaned)
    if len(packages) > 1:
        raise ValueError("Java entry_point cannot contain multiple package declarations")

    public_classes = _JAVA_PUBLIC_CLASS_RE.findall(cleaned)
    if len(public_classes) > 1:
        raise ValueError("Java entry_point cannot declare multiple public classes")
    if public_classes and public_classes[0] != stem:
        raise ValueError(
            f"Java entry_point '{entry_file.path}' declares public class '{public_classes[0]}' "
            f"which does not match filename '{stem}.java'"
        )

    if packages:
        pkg = packages[0]
        pkg_dir = pkg.replace(".", "/")
        parent_dir = posixpath.dirname(entry_file.path)
        if parent_dir != pkg_dir and not parent_dir.endswith(f"/{pkg_dir}"):
            raise ValueError(
                f"Java entry_point directory '{parent_dir}' does not match package '{pkg}'"
            )
        return f"{pkg}.{stem}"

    return stem


def _validate_go_mod(go_mod_file: ValidatedProjectFile) -> None:
    """Strictly validate offline root go.mod without external dependencies or toolchain."""
    has_module = False
    for raw_line in go_mod_file.content.splitlines():
        line = raw_line.split("//", 1)[0].strip()
        if not line:
            continue
        if line.startswith("module "):
            if has_module:
                raise ValueError("go.mod cannot contain multiple module declarations")
            mod_name = line[len("module "):].strip()
            if not _GO_MODULE_RE.match(mod_name):
                raise ValueError("go.mod declares an unsupported module path")
            has_module = True
        elif _GO_DIRECTIVE_RE.match(line):
            continue
        else:
            raise ValueError(
                "go.mod allows only 'module' and 'go' directives; external require/replace/toolchain directives are unsupported"
            )
    if not has_module:
        raise ValueError("go.mod must include a valid module declaration")


def _validate_package_json(pkg_file: ValidatedProjectFile) -> None:
    """Treat package.json strictly as data and reject script hooks or dependency blocks."""
    try:
        data = json.loads(pkg_file.content)
    except json.JSONDecodeError as exc:
        raise ValueError("package.json must contain valid JSON") from exc
    if not isinstance(data, dict):
        raise ValueError("package.json root value must be a JSON object")
    for forbidden in ("scripts", "dependencies", "devDependencies", "optionalDependencies"):
        if forbidden in data and data[forbidden]:
            raise ValueError(f"package.json '{forbidden}' is not supported in offline execution")


def validate_language_project(
    spec: LanguageSpec,
    entry_point: str,
    validated_files: list[ValidatedProjectFile],
    total_bytes: int,
) -> ValidatedProject:
    """Validate entry_point compatibility and language-specific multi-file invariants."""
    lang = spec.language_id
    by_path = {f.path: f for f in validated_files}
    entry_file = by_path[entry_point]

    java_main_class: Optional[str] = None
    go_use_module = False

    if lang == "python":
        if not entry_point.endswith(".py"):
            raise ValueError("Python entry_point must end with '.py'")
    elif lang == "c":
        if not entry_point.endswith(_C_SOURCE_EXTS):
            raise ValueError("C entry_point must end with '.c'")
        for f in validated_files:
            if not f.path.endswith(_C_ALL_EXTS):
                raise ValueError(f"Unsupported file type in C project: '{f.path}'")
    elif lang == "cpp":
        if not entry_point.endswith(_CPP_SOURCE_EXTS):
            raise ValueError("C++ entry_point must end with '.cpp', '.cc', or '.cxx'")
        for f in validated_files:
            if not f.path.endswith(_CPP_ALL_EXTS):
                raise ValueError(f"Unsupported file type in C++ project: '{f.path}'")
    elif lang == "java":
        if not entry_point.endswith(".java"):
            raise ValueError("Java entry_point must end with '.java'")
        for f in validated_files:
            if not f.path.endswith(".java"):
                raise ValueError(f"Unsupported file type in Java project: '{f.path}'")
        java_main_class = _parse_java_entry_class(entry_file)
    elif lang == "javascript":
        if not entry_point.endswith(_JS_ENTRY_EXTS):
            raise ValueError("JavaScript entry_point must end with '.js', '.mjs', or '.cjs'")
        for f in validated_files:
            if not f.path.endswith(_JS_ALL_EXTS):
                raise ValueError(f"Unsupported file type in JavaScript project: '{f.path}'")
            if f.path == "package.json":
                _validate_package_json(f)
            elif f.path.endswith(".json"):
                try:
                    json.loads(f.content)
                except json.JSONDecodeError as exc:
                    raise ValueError(f"Invalid JSON in '{f.path}'") from exc
    elif lang == "php":
        if not entry_point.endswith(".php"):
            raise ValueError("PHP entry_point must end with '.php'")
    elif lang == "ruby":
        if not entry_point.endswith(".rb"):
            raise ValueError("Ruby entry_point must end with '.rb'")
    elif lang == "go":
        if not entry_point.endswith(".go"):
            raise ValueError("Go entry_point must end with '.go'")
        go_mod_files = [f for f in validated_files if posixpath.basename(f.path) == "go.mod"]
        for f in go_mod_files:
            if f.path != "go.mod":
                raise ValueError("go.mod is only supported at the project root")
        for f in validated_files:
            if f.path != "go.mod" and not f.path.endswith(".go"):
                raise ValueError(f"Unsupported file type in Go project: '{f.path}'")
        if go_mod_files:
            _validate_go_mod(go_mod_files[0])
            go_use_module = True
        else:
            entry_dir = posixpath.dirname(entry_point)
            for f in validated_files:
                if f.path.endswith(".go") and posixpath.dirname(f.path) != entry_dir:
                    raise ValueError(
                        "Go projects with nested packages require a root 'go.mod' file"
                    )
    else:
        raise ValueError(f"Unsupported language '{lang}'")

    return ValidatedProject(
        language_id=lang,
        entry_point=entry_point,
        files=tuple(validated_files),
        total_bytes=total_bytes,
        java_main_class=java_main_class,
        go_use_module=go_use_module,
    )


def _open_dir_nofollow(name: str, *, dir_fd: int) -> int:
    flags = os.O_RDONLY | os.O_DIRECTORY
    if hasattr(os, "O_NOFOLLOW"):
        flags |= os.O_NOFOLLOW
    return os.open(name, flags, dir_fd=dir_fd)


def _ensure_contained_non_symlink_path(root_real: str, candidate: str) -> None:
    """Verify candidate path has no symlink ancestors and stays strictly inside root_real."""
    if os.path.islink(candidate):
        raise OSError(f"Symlink encountered at '{candidate}'")
    resolved = os.path.realpath(candidate)
    if os.path.commonpath([root_real, resolved]) != root_real:
        raise OSError(f"Path '{candidate}' escapes workspace root")


def _materialize_windows_contained(
    root_dir: str,
    project: ValidatedProject,
    *,
    create_build_dir: bool = False,
) -> None:
    """Safely materialize project workspace on platforms without O_DIRECTORY/dir_fd (Windows)."""
    if os.path.islink(root_dir):
        raise OSError("Workspace root cannot be a symlink")
    root_real = os.path.realpath(root_dir)
    if not os.path.isdir(root_real):
        raise OSError("Workspace root is not a directory")

    if create_build_dir:
        build_path = os.path.join(root_real, BUILD_DIR_NAME)
        os.makedirs(build_path, exist_ok=True)
        _ensure_contained_non_symlink_path(root_real, build_path)

    for vfile in project.files:
        parts = vfile.path.split("/")
        cur_path = root_real
        for seg in parts[:-1]:
            cur_path = os.path.join(cur_path, seg)
            if os.path.lexists(cur_path):
                if os.path.islink(cur_path) or not os.path.isdir(cur_path):
                    raise OSError(f"Non-directory or symlink encountered for path segment '{seg}'")
            else:
                os.mkdir(cur_path)
            _ensure_contained_non_symlink_path(root_real, cur_path)

        leaf_path = os.path.join(cur_path, parts[-1])
        if os.path.lexists(leaf_path):
            raise FileExistsError(f"Duplicate or pre-existing target at '{vfile.path}'")
        _ensure_contained_non_symlink_path(root_real, cur_path)

        leaf_flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL
        leaf_fd = os.open(leaf_path, leaf_flags, 0o600)
        try:
            data = vfile.content.encode("utf-8", errors="strict")
            view = memoryview(data)
            written = 0
            while written < len(data):
                n = os.write(leaf_fd, view[written:])
                if n <= 0:
                    raise OSError("Zero bytes written during workspace materialization")
                written += n
        finally:
            os.close(leaf_fd)


def _materialize_posix_dir_fd(
    root_dir: str,
    project: ValidatedProject,
    *,
    create_build_dir: bool = False,
) -> None:
    """Safely create project directories and files inside root_dir using dir_fd + O_NOFOLLOW."""
    root_flags = os.O_RDONLY | os.O_DIRECTORY
    if hasattr(os, "O_NOFOLLOW"):
        root_flags |= os.O_NOFOLLOW

    root_fd = os.open(root_dir, root_flags)
    try:
        os.chmod(root_dir, 0o700)
        if create_build_dir:
            os.mkdir(BUILD_DIR_NAME, 0o700, dir_fd=root_fd)

        for vfile in project.files:
            parts = vfile.path.split("/")
            parent_parts = parts[:-1]
            leaf_name = parts[-1]

            opened_fds: list[int] = []
            cur_fd = root_fd
            try:
                for seg in parent_parts:
                    try:
                        os.mkdir(seg, 0o700, dir_fd=cur_fd)
                    except FileExistsError:
                        pass
                    next_fd = _open_dir_nofollow(seg, dir_fd=cur_fd)
                    st = os.fstat(next_fd)
                    if not stat.S_ISDIR(st.st_mode):
                        os.close(next_fd)
                        raise OSError(f"Non-directory encountered for path segment '{seg}'")
                    opened_fds.append(next_fd)
                    cur_fd = next_fd

                leaf_flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL
                if hasattr(os, "O_NOFOLLOW"):
                    leaf_flags |= os.O_NOFOLLOW
                leaf_fd = os.open(leaf_name, leaf_flags, 0o600, dir_fd=cur_fd)
                try:
                    data = vfile.content.encode("utf-8", errors="strict")
                    view = memoryview(data)
                    written = 0
                    while written < len(data):
                        n = os.write(leaf_fd, view[written:])
                        if n <= 0:
                            raise OSError("Zero bytes written during workspace materialization")
                        written += n
                finally:
                    os.close(leaf_fd)
            finally:
                for fd in reversed(opened_fds):
                    os.close(fd)
    finally:
        os.close(root_fd)


def materialize_project_workspace(
    root_dir: str,
    project: ValidatedProject,
    *,
    create_build_dir: bool = False,
) -> None:
    """Safely create project directories and files inside root_dir across POSIX and Windows."""
    if os.name != "nt" and hasattr(os, "O_DIRECTORY"):
        _materialize_posix_dir_fd(
            root_dir,
            project,
            create_build_dir=create_build_dir,
        )
        return
    _materialize_windows_contained(
        root_dir,
        project,
        create_build_dir=create_build_dir,
    )


def build_project_commands(
    spec: LanguageSpec,
    project: ValidatedProject,
) -> tuple[Optional[tuple[str, ...]], tuple[str, ...], tuple[tuple[str, str], ...]]:
    """Construct validated fixed-argv compile/run commands and env vars for a project."""
    lang = spec.language_id
    entry_abs = f"/workspace/{project.entry_point}"

    if lang == "python":
        return None, ("python", "--", entry_abs), (("PYTHONPATH", "/workspace"),)
    if lang == "javascript":
        return None, ("node", "--", entry_abs), ()
    if lang == "php":
        return None, ("php", "-f", entry_abs), ()
    if lang == "ruby":
        return None, ("ruby", "--", entry_abs), ()

    build_dir_abs = f"/workspace/{BUILD_DIR_NAME}"
    out_bin = f"{build_dir_abs}/app"

    if lang == "c":
        sources = tuple(f"/workspace/{f.path}" for f in project.files if f.path.endswith(_C_SOURCE_EXTS))
        return ("gcc", "-I", "/workspace", "-O2", "-o", out_bin, *sources), (out_bin,), ()
    if lang == "cpp":
        sources = tuple(f"/workspace/{f.path}" for f in project.files if f.path.endswith(_CPP_SOURCE_EXTS))
        return ("g++", "-I", "/workspace", "-O2", "-o", out_bin, *sources), (out_bin,), ()
    if lang == "java":
        sources = tuple(f"/workspace/{f.path}" for f in project.files if f.path.endswith(".java"))
        if not project.java_main_class:
            raise ValueError("Missing resolved Java main class for multi-file project")
        return ("javac", "-d", build_dir_abs, *sources), ("java", "-cp", build_dir_abs, project.java_main_class), ()
    if lang == "go":
        if project.go_use_module:
            entry_dir = posixpath.dirname(project.entry_point)
            pkg_target = "./" if not entry_dir else f"./{entry_dir}"
            return ("go", "build", "-o", out_bin, pkg_target), (out_bin,), ()
        sources = tuple(f"/workspace/{f.path}" for f in project.files if f.path.endswith(".go"))
        return ("go", "build", "-o", out_bin, *sources), (out_bin,), ()

    raise ValueError(f"Unsupported multi-file language '{lang}'")
