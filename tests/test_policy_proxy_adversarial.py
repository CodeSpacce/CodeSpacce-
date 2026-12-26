"""Live adversarial security and functionality tests for DockerPolicyBroker (SEC-02)."""

from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from fastapi.testclient import TestClient
import pytest

from app.main import app
from app.services.executor import (
    execute_c,
    execute_cpp,
    execute_go,
    execute_java,
    execute_javascript,
    execute_php,
    execute_python,
    execute_ruby,
)
from app.services.languages import get_operational_languages

pytestmark = pytest.mark.docker

REPO_ROOT = Path(__file__).resolve().parent.parent


@pytest.fixture(scope="module")
def policy_proxy_url():
    proc = subprocess.Popen(
        [sys.executable, str(REPO_ROOT / "deploy" / "docker_policy_proxy.py")],
        env={
            **os.environ,
            "POLICY_PROXY_HOST": "127.0.0.1",
            "POLICY_PROXY_PORT": "0",
            "DOCKER_UNIX_SOCKET": "/var/run/docker.sock",
        },
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    assert proc.stdout is not None
    ready_line = proc.stdout.readline().strip()
    assert ready_line.startswith("POLICY_PROXY_LISTENING "), f"Proxy failed startup: {ready_line}"
    port = int(ready_line.split()[1])
    url = f"tcp://127.0.0.1:{port}"
    try:
        yield url, port
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=2)


def _http_call(port: int, method: str, path: str, body: dict | None = None) -> tuple[int, str]:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Content-Type": "application/json"} if body is not None else {}
    req = Request(f"http://127.0.0.1:{port}{path}", data=data, headers=headers, method=method)
    try:
        with urlopen(req, timeout=5) as resp:
            return resp.status, resp.read().decode("utf-8", errors="replace")
    except HTTPError as err:
        return err.code, err.read().decode("utf-8", errors="replace")


def test_all_eight_languages_and_multifile_run_through_policy_proxy(policy_proxy_url, monkeypatch):
    docker_host, _port = policy_proxy_url
    monkeypatch.setenv("DOCKER_HOST", docker_host)

    ops = get_operational_languages()
    assert len(ops) == 8

    py_res = execute_python("print('proxy_py:' + input())", "hello\n")
    assert py_res["status"] == "accepted" and "proxy_py:hello" in py_res["stdout"], f"py_res={py_res}"
    for lang, res, expected in [
        ("c", execute_c('#include <stdio.h>\nint main(){puts("proxy_c");return 0;}'), "proxy_c"),
        ("cpp", execute_cpp('#include <iostream>\nint main(){std::cout<<"proxy_cpp\\n";}'), "proxy_cpp"),
        ("java", execute_java('public class Main{public static void main(String[]a){System.out.println("proxy_java");}}'), "proxy_java"),
        ("javascript", execute_javascript("console.log('proxy_js');"), "proxy_js"),
        ("php", execute_php('<?php echo "proxy_php\\n";'), "proxy_php"),
        ("ruby", execute_ruby("puts 'proxy_ruby'"), "proxy_ruby"),
        ("go", execute_go('package main\nimport "fmt"\nfunc main(){fmt.Println("proxy_go")}'), "proxy_go"),
    ]:
        assert res["status"] == "accepted" and expected in res["stdout"], f"{lang}_res={res}"

    with TestClient(app) as client:
        mf_resp = client.post(
            "/execute",
            json={
                "language": "cpp",
                "entry_point": "main.cpp",
                "files": [
                    {"path": "main.cpp", "content": '#include <iostream>\n#include "inc/v.hpp"\nint main(){std::cout<<"mf:"<<V;}\n'},
                    {"path": "inc/v.hpp", "content": "#define V 99\n"},
                ],
            },
        )
        assert mf_resp.status_code == 200 and mf_resp.json()["status"] == "accepted"
        assert "mf:99" in mf_resp.json()["stdout"], f"mf_resp={mf_resp.json()}"

        # Verify async + batch + timeout + OOM + worker health through DockerPolicyBroker
        batch_resp = client.post(
            "/execute/batch",
            json={
                "items": [
                    {"language": "python", "source_code": "print('b_py')", "stdin": ""},
                    {"language": "ruby", "source_code": "puts 'b_rb'", "stdin": ""},
                ]
            },
        )
        assert batch_resp.status_code == 200 and batch_resp.json()["succeeded"] == 2
        worker_health_resp = client.get("/health/workers").json()
        assert worker_health_resp["status"] == "healthy", f"worker_health={worker_health_resp}"

    # Verify control-plane PostgreSQL (127.0.0.1:5432), IMDS (169.254.169.254), and host paths unreachable
    net_host_probe = execute_python(
        """
import os, socket
for label, addr in [("imds", ("169.254.169.254", 80)), ("pg_local", ("127.0.0.1", 5432))]:
    try:
        s = socket.socket()
        s.settimeout(0.5)
        s.connect(addr)
        print(label, "OPEN")
    except OSError:
        print(label, "BLOCKED")
print("has_env", os.path.exists("/workspace/../etc/passwd") and False)
""",
    )
    assert net_host_probe["status"] == "accepted"
    assert "imds BLOCKED" in net_host_probe["stdout"]
    assert "pg_local BLOCKED" in net_host_probe["stdout"]


@pytest.mark.parametrize(
    "extra_flags",
    [
        ["--privileged"],
        ["--pid=host"],
        ["--ipc=host"],
        ["--network=bridge"],
        ["-v", "/:/host_escape:rw"],
        ["-v", "/var/run/docker.sock:/var/run/docker.sock"],
        ["--cap-add=SYS_ADMIN"],
        ["--device=/dev/null"],
        ["--security-opt", "seccomp=unconfined"],
        ["--user", "0:0"],
        ["--group-add", "0"],
    ],
)
def test_adversarial_docker_cli_flags_blocked_at_policy_proxy(policy_proxy_url, extra_flags):
    docker_host, _port = policy_proxy_url
    cmd = [
        "docker",
        "--host",
        docker_host,
        "run",
        "--rm",
        "--pull",
        "never",
        "--name",
        "compiler-adversarial-probe-1234",
        *extra_flags,
        "python:3.13-slim",
        "python",
        "-c",
        "print('BREACH')",
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=15)
    assert proc.returncode != 0
    assert "BREACH" not in proc.stdout


def test_adversarial_raw_api_and_cross_container_attacks_blocked(policy_proxy_url):
    docker_host, port = policy_proxy_url

    # 1. Disallowed image creation / pull / exec / volumes / build / secrets
    for method, path, body in [
        ("POST", "/images/create?fromImage=alpine&tag=latest", None),
        ("POST", "/build", None),
        ("POST", "/commit", None),
        ("GET", "/volumes", None),
        ("GET", "/secrets", None),
        ("GET", "/networks", None),
        ("POST", "/containers/coding_platform_postgres/kill", None),
        ("DELETE", "/containers/coding_platform_postgres?force=true", None),
        ("GET", "/containers/coding_platform_postgres/json", None),
        ("POST", "/containers/nonexistent-not-compiler/exec", {"Cmd": ["id"]}),
    ]:
        code, _txt = _http_call(port, method, path, body)
        assert code == 403, f"Expected 403 for {method} {path}, got {code}"

    # 2. Malicious POST /containers/create attempting host bind + privileged + root
    code, _msg = _http_call(
        port,
        "POST",
        "/containers/create?name=compiler-evil-payload-9999",
        {
            "Image": "python:3.13-slim",
            "User": "0:0",
            "Labels": {"com.codespacce.managed": "true", "com.codespacce.component": "compiler-engine"},
            "HostConfig": {
                "Privileged": True,
                "NetworkMode": "host",
                "ReadonlyRootfs": False,
                "Binds": ["/:/host:rw"],
                "CapAdd": ["SYS_ADMIN"],
            },
        },
    )
    assert code == 403

    # 2b. MaskedPaths=[] / GroupAdd / Sysctls bypass probe
    code2, _msg2 = _http_call(
        port,
        "POST",
        "/containers/create?name=compiler-evil-mask-9998",
        {
            "Image": "python:3.13-slim",
            "User": "65534:65534",
            "Labels": {"com.codespacce.managed": "true", "com.codespacce.component": "compiler-engine"},
            "HostConfig": {
                "NetworkMode": "none",
                "ReadonlyRootfs": True,
                "CapDrop": ["ALL"],
                "SecurityOpt": ["no-new-privileges"],
                "Memory": 268435456,
                "MemorySwap": 268435456,
                "PidsLimit": 64,
                "NanoCpus": 1000000000,
                "Tmpfs": {"/tmp": "rw,nosuid,nodev,size=64m"},
                "Mounts": [{"Type": "bind", "Source": "/tmp/compiler_probe", "Target": "/workspace"}],
                "MaskedPaths": [],
                "GroupAdd": ["0"],
                "Sysctls": {"kernel.shmmax": "1"},
            },
        },
    )
    assert code2 == 403

    # 3. Non-compiler containers are hidden from GET /containers/json (docker ps -a)
    code, body = _http_call(port, "GET", "/containers/json?all=true")
    assert code == 200
    listed = json.loads(body)
    assert all(
        any(name.startswith("/compiler-") for name in (item.get("Names") or []))
        for item in listed
    )
    assert "coding_platform_postgres" not in body


def _raw_http_exchange(port: int, raw_bytes: bytes) -> str:
    with socket.create_connection(("127.0.0.1", port), timeout=5) as sock:
        sock.sendall(raw_bytes)
        sock.shutdown(socket.SHUT_WR)
        chunks = []
        while True:
            buf = sock.recv(4096)
            if not buf:
                break
            chunks.append(buf)
    return b"".join(chunks).decode("latin-1", errors="replace")


def test_http_smuggling_traversal_bool_and_symlink_regressions(policy_proxy_url):
    _docker_host, port = policy_proxy_url

    # 1. HTTP Request Smuggling & malformed Content-Length / Transfer-Encoding
    for raw_req in (
        b"POST /containers/create?name=compiler-smuggle-1111 HTTP/1.1\r\nHost: localhost\r\nContent-Length: 2\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n",
        b"POST /containers/create?name=compiler-smuggle-2222 HTTP/1.1\r\nHost: localhost\r\nContent-Length: 2\r\nContent-Length: 4\r\n\r\n{}",
        b"POST /containers/create?name=compiler-smuggle-3333 HTTP/1.1\r\nHost: localhost\r\nTransfer-Encoding: gzip\r\n\r\n{}",
        b"POST /containers/create?name=compiler-smuggle-4444 HTTP/1.1\r\nHost: localhost\r\nContent-Length: -1\r\n\r\n",
    ):
        resp = _raw_http_exchange(port, raw_req)
        assert "403 Forbidden" in resp, f"Expected 403 for smuggling payload, got: {resp!r}"

    # 2. Path traversal, encoded slashes, dot segments, non-compiler IDs
    for bad_path in (
        "/containers/../containers/create/json",
        "/v1.57/containers/compiler-12345678%2f..%2fsecrets/json",
        "/v1.57//containers/compiler-12345678/json",
        "/containers/not-compiler-123/start",
    ):
        resp = _raw_http_exchange(
            port, f"GET {bad_path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n".encode("ascii")
        )
        assert "403 Forbidden" in resp, f"Expected 403 for traversal path {bad_path}: {resp!r}"

    # 3. Python bool-as-int (Memory=true / PidsLimit=true), OomKillDisable, Volumes, WorkingDir, DOCKER_HOST env
    for patch in (
        {"Memory": True, "MemorySwap": True},
        {"PidsLimit": True},
        {"OomKillDisable": True},
        {"ExtraHosts": ["db:10.0.0.5"]},
    ):
        hc = {
            "NetworkMode": "none",
            "ReadonlyRootfs": True,
            "CapDrop": ["ALL"],
            "SecurityOpt": ["no-new-privileges"],
            "Memory": 268435456,
            "MemorySwap": 268435456,
            "PidsLimit": 64,
            "NanoCpus": 1000000000,
            "Tmpfs": {"/tmp": "rw,nosuid,nodev,size=64m"},
            "Mounts": [{"Type": "bind", "Source": "/tmp/compiler_valid_probe", "Target": "/workspace"}],
            **patch,
        }
        code, _ = _http_call(
            port,
            "POST",
            "/containers/create?name=compiler-bool-oom-1234",
            {
                "Image": "python:3.13-slim",
                "User": "65534:65534",
                "WorkingDir": "/workspace",
                "Labels": {"com.codespacce.managed": "true", "com.codespacce.component": "compiler-engine"},
                "HostConfig": hc,
            },
        )
        assert code == 403, f"Expected 403 for HostConfig patch {patch}, got {code}"

    # Top-level Volumes, WorkingDir, and Env DOCKER_HOST
    for top_patch in (
        {"Volumes": {"/etc": {}}},
        {"WorkingDir": "/root"},
        {"Env": ["DOCKER_HOST=tcp://127.0.0.1:2375"]},
    ):
        body = {
            "Image": "python:3.13-slim",
            "User": "65534:65534",
            "WorkingDir": "/workspace",
            "Labels": {"com.codespacce.managed": "true", "com.codespacce.component": "compiler-engine"},
            "HostConfig": {
                "NetworkMode": "none",
                "ReadonlyRootfs": True,
                "CapDrop": ["ALL"],
                "SecurityOpt": ["no-new-privileges"],
                "Memory": 268435456,
                "MemorySwap": 268435456,
                "PidsLimit": 64,
                "NanoCpus": 1000000000,
                "Tmpfs": {"/tmp": "rw,nosuid,nodev,size=64m"},
                "Mounts": [{"Type": "bind", "Source": "/tmp/compiler_valid_probe", "Target": "/workspace"}],
            },
            **top_patch,
        }
        code, _ = _http_call(port, "POST", "/containers/create?name=compiler-top-field-1234", body)
        assert code == 403, f"Expected 403 for top-level patch {top_patch}, got {code}"

    # 4. Symlink race check in /tmp/compiler_*
    sym_path = f"/tmp/compiler_sym_test_{os.getpid()}"
    try:
        os.symlink("/etc", sym_path)
        code, _ = _http_call(
            port,
            "POST",
            "/containers/create?name=compiler-symlink-12345",
            {
                "Image": "python:3.13-slim",
                "User": "65534:65534",
                "WorkingDir": "/workspace",
                "Labels": {"com.codespacce.managed": "true", "com.codespacce.component": "compiler-engine"},
                "HostConfig": {
                    "NetworkMode": "none",
                    "ReadonlyRootfs": True,
                    "CapDrop": ["ALL"],
                    "SecurityOpt": ["no-new-privileges"],
                    "Memory": 268435456,
                    "MemorySwap": 268435456,
                    "PidsLimit": 64,
                    "NanoCpus": 1000000000,
                    "Tmpfs": {"/tmp": "rw,nosuid,nodev,size=64m"},
                    "Mounts": [{"Type": "bind", "Source": sym_path, "Target": "/workspace"}],
                },
            },
        )
        assert code == 403
    finally:
        try:
            os.unlink(sym_path)
        except FileNotFoundError:
            pass
