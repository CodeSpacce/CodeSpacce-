"""Centralized compiler language specifications and service availability policy."""

from dataclasses import dataclass
import logging
import os
import subprocess
from typing import Optional

logger = logging.getLogger(__name__)

_DEFAULT_TMPFS_SPEC = "/tmp:rw,nosuid,nodev,size=64m"
_GO_TMPFS_SPEC = "/tmp:rw,nosuid,nodev,size=128m"
_GO_SANDBOX_ENV = (
    ("HOME", "/tmp"),
    ("TMPDIR", "/tmp"),
    ("GOTMPDIR", "/tmp"),
    ("GOCACHE", "/tmp/go-build"),
    ("GOPATH", "/tmp/gopath"),
    ("GOMODCACHE", "/tmp/gopath/pkg/mod"),
    ("GOPROXY", "off"),
    ("GOSUMDB", "off"),
    ("GOTOOLCHAIN", "local"),
    ("CGO_ENABLED", "0"),
)


@dataclass(frozen=True)
class LanguageSpec:
    """Immutable sandbox execution specification for a supported language."""

    language_id: str
    display_name: str
    extension: str
    source_filename: str
    docker_image: str
    runtime_type: str
    compile_command: Optional[tuple[str, ...]]
    execute_command: tuple[str, ...]
    timeout_seconds: int
    memory_limit: str
    runtime_version: str
    runtime_verified: bool
    tmpfs_spec: str = _DEFAULT_TMPFS_SPEC
    env_vars: tuple[tuple[str, str], ...] = ()
    allowed_entry_extensions: tuple[str, ...] = ()
    supports_multi_file: bool = True


LANGUAGE_REGISTRY: dict[str, LanguageSpec] = {
    "python": LanguageSpec(
        language_id="python",
        display_name="Python",
        extension=".py",
        source_filename="main.py",
        docker_image="python:3.13-slim",
        runtime_type="interpreted",
        compile_command=None,
        execute_command=("python", "main.py"),
        timeout_seconds=5,
        memory_limit="256m",
        runtime_version="Python 3.13.18",
        runtime_verified=True,
        allowed_entry_extensions=(".py",),
    ),
    "c": LanguageSpec(
        language_id="c",
        display_name="C",
        extension=".c",
        source_filename="main.c",
        docker_image="gcc:14",
        runtime_type="compiled",
        compile_command=("gcc", "main.c", "-O2", "-o", "main"),
        execute_command=("sh", "-c", "./main"),
        timeout_seconds=5,
        memory_limit="256m",
        runtime_version="GCC 14.4.0",
        runtime_verified=True,
        allowed_entry_extensions=(".c",),
    ),
    "cpp": LanguageSpec(
        language_id="cpp",
        display_name="C++",
        extension=".cpp",
        source_filename="main.cpp",
        docker_image="gcc:14",
        runtime_type="compiled",
        compile_command=("g++", "main.cpp", "-O2", "-o", "main"),
        execute_command=("sh", "-c", "./main"),
        timeout_seconds=5,
        memory_limit="256m",
        runtime_version="G++ 14.4.0",
        runtime_verified=True,
        allowed_entry_extensions=(".cpp", ".cc", ".cxx"),
    ),
    "java": LanguageSpec(
        language_id="java",
        display_name="Java",
        extension=".java",
        source_filename="Main.java",
        docker_image="eclipse-temurin:21-jdk",
        runtime_type="compiled",
        compile_command=("javac", "Main.java"),
        execute_command=("java", "Main"),
        timeout_seconds=8,
        memory_limit="512m",
        runtime_version="OpenJDK 21.0.13.1 LTS",
        runtime_verified=True,
        allowed_entry_extensions=(".java",),
    ),
    "javascript": LanguageSpec(
        language_id="javascript",
        display_name="JavaScript",
        extension=".js",
        source_filename="main.js",
        docker_image="node:24-bookworm-slim",
        runtime_type="interpreted",
        compile_command=None,
        execute_command=("node", "/workspace/main.js"),
        timeout_seconds=5,
        memory_limit="256m",
        runtime_version="Node.js v24.24.0",
        runtime_verified=True,
        allowed_entry_extensions=(".js", ".mjs", ".cjs"),
    ),
    "php": LanguageSpec(
        language_id="php",
        display_name="PHP",
        extension=".php",
        source_filename="main.php",
        docker_image="php:8.4-cli",
        runtime_type="interpreted",
        compile_command=None,
        execute_command=("php", "/workspace/main.php"),
        timeout_seconds=5,
        memory_limit="256m",
        runtime_version="PHP 8.4.29 CLI",
        runtime_verified=True,
        allowed_entry_extensions=(".php",),
    ),
    "ruby": LanguageSpec(
        language_id="ruby",
        display_name="Ruby",
        extension=".rb",
        source_filename="main.rb",
        docker_image="ruby:3.4-slim",
        runtime_type="interpreted",
        compile_command=None,
        execute_command=("ruby", "/workspace/main.rb"),
        timeout_seconds=5,
        memory_limit="256m",
        runtime_version="Ruby 3.4.13",
        runtime_verified=True,
        allowed_entry_extensions=(".rb",),
    ),
    "go": LanguageSpec(
        language_id="go",
        display_name="Go",
        extension=".go",
        source_filename="main.go",
        docker_image="golang:1.26-bookworm",
        runtime_type="compiled",
        compile_command=("go", "build", "-o", "/workspace/main", "/workspace/main.go"),
        execute_command=("/workspace/main",),
        timeout_seconds=50,
        memory_limit="512m",
        runtime_version="Go 1.26.12",
        runtime_verified=True,
        tmpfs_spec=_GO_TMPFS_SPEC,
        env_vars=_GO_SANDBOX_ENV,
        allowed_entry_extensions=(".go",),
    ),
}


def normalize_language(language: str) -> str:
    """Normalize a requested language identifier without adding aliases."""
    return language.strip().lower()


def get_language_spec(language: str) -> Optional[LanguageSpec]:
    """Return the LanguageSpec for a normalized language identifier, if supported."""
    return LANGUAGE_REGISTRY.get(normalize_language(language))


def supported_languages_detail() -> str:
    """Format the canonical 400 error detail listing implemented languages."""
    names = ", ".join(spec.display_name for spec in LANGUAGE_REGISTRY.values())
    return f"Currently supported languages: {names}"


def is_docker_image_local(image: str, timeout: float = 1.5) -> bool:
    """Check read-only whether a runtime image exists locally without pulling."""
    try:
        res = subprocess.run(
            ["docker", "image", "inspect", image],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            timeout=timeout,
        )
        return res.returncode == 0
    except Exception:
        return False


def get_operational_languages() -> list[str]:
    """Return configured, verified, and locally available language IDs for GET /languages.

    Unknown IDs in COMPILER_OPERATIONAL_LANGUAGES are ignored with a warning, and
    overrides never advertise runtimes that are unverified or absent locally.
    """
    override = os.environ.get("COMPILER_OPERATIONAL_LANGUAGES")
    allowed: Optional[set[str]] = None
    if override is not None:
        raw_items = [normalize_language(item) for item in override.split(",") if item.strip()]
        unknown = [item for item in raw_items if item not in LANGUAGE_REGISTRY]
        if unknown:
            logger.warning("Ignoring unknown language IDs in COMPILER_OPERATIONAL_LANGUAGES: %s", unknown)
        allowed = {item for item in raw_items if item in LANGUAGE_REGISTRY}

    image_cache: dict[str, bool] = {}
    operational: list[str] = []
    for lang_id, spec in LANGUAGE_REGISTRY.items():
        if not spec.runtime_verified:
            continue
        if allowed is not None and lang_id not in allowed:
            continue
        if spec.docker_image not in image_cache:
            image_cache[spec.docker_image] = is_docker_image_local(spec.docker_image)
        if image_cache[spec.docker_image]:
            operational.append(lang_id)
    return operational
