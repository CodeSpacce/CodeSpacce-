"""Centralized compiler language specifications and service availability policy."""

from dataclasses import dataclass
import json
import logging
import os
import subprocess
from typing import Optional

logger = logging.getLogger(__name__)

_DEFAULT_TMPFS_SPEC = "/tmp:rw,nosuid,nodev,size=64m"
_GO_TMPFS_SPEC = "/tmp:rw,nosuid,nodev,size=128m"
_BUILD_DIR_PATH = "/workspace/__codespacce_build__"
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
    docker_digest: str = ""
    tmpfs_spec: str = _DEFAULT_TMPFS_SPEC
    env_vars: tuple[tuple[str, str], ...] = ()
    allowed_entry_extensions: tuple[str, ...] = ()
    supports_multi_file: bool = True

    @property
    def pinned_image_ref(self) -> str:
        """Return the immutable digest-pinned image reference when available."""
        if self.docker_digest:
            return f"{self.docker_image}@{self.docker_digest}"
        return self.docker_image


LANGUAGE_REGISTRY: dict[str, LanguageSpec] = {
    "python": LanguageSpec(
        language_id="python",
        display_name="Python",
        extension=".py",
        source_filename="main.py",
        docker_image="python:3.13-slim",
        docker_digest="sha256:168d3a5d10f2152f8e8d77b6843ac82c22a846cfefeef7afdf9aa630404e82a7",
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
        docker_digest="sha256:6c530332472c90f01c645c37b849518d5d26e450ff7812d49ace44fade708727",
        runtime_type="compiled",
        compile_command=("gcc", "/workspace/main.c", "-O2", "-o", f"{_BUILD_DIR_PATH}/main"),
        execute_command=("sh", "-c", f"{_BUILD_DIR_PATH}/main"),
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
        docker_digest="sha256:6c530332472c90f01c645c37b849518d5d26e450ff7812d49ace44fade708727",
        runtime_type="compiled",
        compile_command=("g++", "/workspace/main.cpp", "-O2", "-o", f"{_BUILD_DIR_PATH}/main"),
        execute_command=("sh", "-c", f"{_BUILD_DIR_PATH}/main"),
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
        docker_digest="sha256:e96f80a2a47215f3bab2927bbdae032cbd0bee7a402a5efd0a6b55e8dc55771a",
        runtime_type="compiled",
        compile_command=("javac", "-d", _BUILD_DIR_PATH, "/workspace/Main.java"),
        execute_command=("java", "-cp", _BUILD_DIR_PATH, "Main"),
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
        docker_digest="sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202",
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
        docker_digest="sha256:cc6198488c02913c0d13f530f3033180d5754c4da03f232d79432483f418add3",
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
        docker_digest="sha256:b52345aadece7434239b7d331ac4e812e79ebbb1d27b9180b2c2685e880fdd8d",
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
        docker_digest="sha256:d82c8c8dab5c865232fec0667bc1d1e7796800739ec1cac0c9ba88dd744adeb0",
        runtime_type="compiled",
        compile_command=("go", "build", "-o", f"{_BUILD_DIR_PATH}/main", "/workspace/main.go"),
        execute_command=(f"{_BUILD_DIR_PATH}/main",),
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


def _strict_digest_check_enabled() -> bool:
    return os.environ.get("COMPILER_VERIFY_IMAGE_DIGESTS", "false").strip().lower() in {
        "1", "true", "yes"
    }


def is_docker_image_local(image: str, timeout: float = 1.5, *, expected_digest: str = "") -> bool:
    """Check read-only whether a runtime image exists locally (and optionally verify digest)."""
    try:
        res = subprocess.run(
            ["docker", "image", "inspect", image],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            timeout=timeout,
        )
        if res.returncode != 0:
            return False
        if expected_digest and _strict_digest_check_enabled():
            raw = res.stdout.decode("utf-8", errors="replace").strip() if isinstance(res.stdout, bytes) else (res.stdout or "").strip()
            if not raw:
                return False
            data = json.loads(raw)
            if not isinstance(data, list) or not data:
                return False
            meta = data[0]
            if meta.get("Os") != "linux" or meta.get("Architecture") != "amd64":
                return False
            repo_digests = meta.get("RepoDigests") or []
            img_id = meta.get("Id") or ""
            return img_id == expected_digest or any(
                isinstance(d, str) and d.endswith(f"@{expected_digest}") for d in repo_digests
            )
        return True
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

    strict_digests = _strict_digest_check_enabled()
    image_cache: dict[tuple[str, str], bool] = {}
    operational: list[str] = []
    for lang_id, spec in LANGUAGE_REGISTRY.items():
        if not spec.runtime_verified:
            continue
        if allowed is not None and lang_id not in allowed:
            continue
        cache_key = (spec.docker_image, spec.docker_digest if strict_digests else "")
        if cache_key not in image_cache:
            if strict_digests and spec.docker_digest:
                image_cache[cache_key] = is_docker_image_local(
                    spec.docker_image, expected_digest=spec.docker_digest
                )
            else:
                image_cache[cache_key] = is_docker_image_local(spec.docker_image)
        if image_cache[cache_key]:
            operational.append(lang_id)
    return operational
