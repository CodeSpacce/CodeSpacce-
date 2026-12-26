"""Verify control-plane vs execution-worker boundary and socket isolation (SEC-02)."""

from __future__ import annotations

import ast
from pathlib import Path
import re

REPO_ROOT = Path(__file__).resolve().parent.parent
DEPLOY_DIR = REPO_ROOT / "deploy"
BACKEND_APP_DIR = REPO_ROOT / "backend" / "app"


def _strip_comments(text: str) -> str:
    return "\n".join(
        line for line in text.splitlines() if not line.lstrip().startswith("#")
    )


def test_control_plane_compose_never_mounts_docker_socket_or_compiler():
    cp_text = _strip_comments((DEPLOY_DIR / "docker-compose.control-plane.yml").read_text(encoding="utf-8"))
    assert "docker.sock" not in cp_text
    assert "compiler:" not in cp_text
    assert "COMPILER_SERVICE_URL:" in cp_text
    assert "COMPILER_INTERNAL_TOKEN:" in cp_text
    assert "read_only: true" in cp_text
    assert "no-new-privileges:true" in cp_text


def test_worker_compose_has_zero_control_plane_secrets_and_isolates_socket():
    worker_text = _strip_comments((DEPLOY_DIR / "docker-compose.worker.yml").read_text(encoding="utf-8"))
    for forbidden in (
        "postgres",
        "DATABASE_URL",
        "JWT_SECRET_KEY",
        "GOOGLE_CLIENT",
        "GITHUB_CLIENT",
        "SMTP_PASSWORD",
    ):
        assert forbidden not in worker_text

    # FastAPI compiler service must use tcp://docker-policy-proxy and non-root user
    assert "DOCKER_HOST: tcp://docker-policy-proxy:2375" in worker_text
    assert 'user: "10001:10001"' in worker_text
    assert "Dockerfile.policy-proxy" in worker_text
    assert "tecnativa/docker-socket-proxy" not in worker_text

    # Only docker-policy-proxy may mount docker.sock (read-only)
    sock_lines = [
        line.strip()
        for line in worker_text.splitlines()
        if line.lstrip().startswith("-") and "docker.sock" in line
    ]
    assert len(sock_lines) == 1
    assert sock_lines[0].endswith(":/var/run/docker.sock:ro")


def test_worker_tls_ingress_and_firewall_lock_down_access():
    tls_conf = (DEPLOY_DIR / "nginx.worker.tls.conf").read_text(encoding="utf-8")
    assert "listen 8443 ssl" in tls_conf
    assert "TLSv1.2 TLSv1.3" in tls_conf
    assert "allow ${CONTROL_PLANE_CIDR};" in tls_conf
    assert "deny all;" in tls_conf
    assert "proxy_pass http://compiler:8001;" in tls_conf

    nft_rules = (DEPLOY_DIR / "worker-firewall.nft.example").read_text(encoding="utf-8")
    assert "policy drop;" in nft_rules
    assert "169.254.169.254 drop" in nft_rules
    assert "tcp dport 8443 accept" in nft_rules


def test_backend_source_never_imports_docker_or_subprocess_or_mounts_socket():
    for py_file in sorted(BACKEND_APP_DIR.rglob("*.py")):
        src = py_file.read_text(encoding="utf-8")
        assert "docker.sock" not in src, f"Unexpected docker.sock reference in {py_file}"
        tree = ast.parse(src, filename=str(py_file))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    assert alias.name not in {"subprocess", "docker"}, f"Forbidden import {alias.name} in {py_file}"
            elif isinstance(node, ast.ImportFrom):
                if node.module:
                    top = node.module.split(".")[0]
                    assert top not in {"subprocess", "docker"}, f"Forbidden from-import {node.module} in {py_file}"


def test_single_host_prod_compose_also_isolates_socket_via_proxy():
    prod_text = _strip_comments((DEPLOY_DIR / "docker-compose.prod.yml").read_text(encoding="utf-8"))
    assert "DOCKER_HOST: tcp://docker-policy-proxy:2375" in prod_text
    assert "Dockerfile.policy-proxy" in prod_text
    assert 'user: "10001:10001"' in prod_text
    sock_lines = [
        line.strip()
        for line in prod_text.splitlines()
        if line.lstrip().startswith("-") and "docker.sock" in line
    ]
    assert len(sock_lines) == 1
    assert sock_lines[0].endswith(":/var/run/docker.sock:ro")
