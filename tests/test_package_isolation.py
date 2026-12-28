"""Tests verifying isolated top-level package resolution for compiler vs backend (GAP-PC-01)."""

from __future__ import annotations

from pathlib import Path
import subprocess
import sys

import app

REPO_ROOT = Path(__file__).resolve().parent.parent


def test_compiler_package_identity_from_repo_root() -> None:
    assert getattr(app, "__codespacce_component__", None) == "compiler-engine"
    assert Path(app.__file__).resolve().parent == (REPO_ROOT / "app").resolve()


def test_backend_package_identity_and_isolated_pytest_config() -> None:
    backend_dir = REPO_ROOT / "backend"
    assert (backend_dir / "pytest.ini").is_file()

    proc = subprocess.run(
        [
            sys.executable,
            "-c",
            "import app; print(getattr(app, '__codespacce_component__', None))",
        ],
        cwd=str(backend_dir),
        capture_output=True,
        text=True,
        check=True,
    )
    assert proc.stdout.strip() == "backend"
