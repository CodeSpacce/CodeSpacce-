"""Phase 8A security tests: ASGI body caps, SEC-06 UTF-8 limits, SEC-07 digests, SEC-03/MF-004 RO isolation, SEC-05 orphan reaper."""

import json
import os
import subprocess
import time

from fastapi.testclient import TestClient
import pytest

from app.main import app
import app.services.executor as executor
from app.services.languages import LANGUAGE_REGISTRY, is_docker_image_local
from app.services.orphan_recovery import (
    COMPONENT_LABEL_VALUE,
    EXEC_ID_LABEL_KEY,
    INSTANCE_LABEL_KEY,
    MANAGED_LABEL_KEY,
    SERVICE_INSTANCE_ID,
    WORKSPACE_ID_LABEL_KEY,
    reconcile_orphans,
    track_active_execution,
)

client = TestClient(app)


def test_asgi_pre_parse_content_length_and_invalid_header(monkeypatch):
    monkeypatch.setenv("COMPILER_MAX_REQUEST_BODY_BYTES", "256")
    # Oversized Content-Length rejected immediately with 413
    resp = client.post(
        "/execute",
        content=b'{"language":"python","source_code":"print(1)"}',
        headers={"Content-Type": "application/json", "Content-Length": "512"},
    )
    assert resp.status_code == 413

    # Invalid negative Content-Length returns 400
    bad_hdr = client.post(
        "/execute",
        content=b'{"language":"python","source_code":"print(1)"}',
        headers={"Content-Type": "application/json", "Content-Length": "-5"},
    )
    assert bad_hdr.status_code == 400


@pytest.mark.anyio
async def test_asgi_chunked_and_forged_content_length_aborted_at_413(monkeypatch):
    import asyncio
    from app.main import MaxBodySizeMiddleware

    monkeypatch.setenv("COMPILER_MAX_REQUEST_BODY_BYTES", "128")
    inner_called = False

    async def dummy_app(scope, receive, send):
        nonlocal inner_called
        inner_called = True
        while True:
            msg = await receive()
            if not msg.get("more_body", False):
                break

    mw = MaxBodySizeMiddleware(dummy_app)
    sent = []

    async def send(msg):
        sent.append(msg)

    chunks = iter([
        {"type": "http.request", "body": b"x" * 100, "more_body": True},
        {"type": "http.request", "body": b"y" * 100, "more_body": False},
    ])

    async def receive():
        return next(chunks)

    # Chunked request without Content-Length exceeding 128 bytes
    scope = {"type": "http", "method": "POST", "path": "/execute", "headers": []}
    await mw(scope, receive, send)
    assert sent[0]["status"] == 413

    # Forged small Content-Length header still caught by streaming byte counter
    sent.clear()
    chunks2 = iter([
        {"type": "http.request", "body": b"z" * 200, "more_body": False},
    ])

    async def receive2():
        return next(chunks2)

    scope2 = {
        "type": "http",
        "method": "POST",
        "path": "/execute",
        "headers": [(b"content-length", b"10")],
    }
    await mw(scope2, receive2, send)
    assert sent[0]["status"] == 413


def test_sec06_legacy_single_file_and_stdin_utf8_byte_limits():
    emoji_over = "🔥" * 300_000  # 300k chars (< 1,048,576 chars) but 1,200,000 UTF-8 bytes
    r_src = client.post(
        "/execute",
        json={"language": "python", "source_code": emoji_over, "stdin": ""},
    )
    assert r_src.status_code == 422

    r_stdin = client.post(
        "/execute",
        json={"language": "python", "source_code": "print(1)", "stdin": emoji_over},
    )
    assert r_stdin.status_code == 422


def test_internal_token_guard_enforced_when_configured(monkeypatch):
    monkeypatch.setenv("COMPILER_INTERNAL_TOKEN", "super-secret-internal-token")
    monkeypatch.setattr("app.routes.execution.execute_python", lambda _s, _i: {
        "status": "accepted", "stdout": "ok", "stderr": "", "compile_output": "", "time": 0.01, "memory": None
    })

    no_hdr = client.post("/execute", json={"language": "python", "source_code": "print(1)"})
    assert no_hdr.status_code == 401

    wrong_hdr = client.post(
        "/execute",
        headers={"X-Compiler-Internal-Token": "wrong"},
        json={"language": "python", "source_code": "print(1)"},
    )
    assert wrong_hdr.status_code == 401

    ok_hdr = client.post(
        "/execute",
        headers={"X-Compiler-Internal-Token": "super-secret-internal-token"},
        json={"language": "python", "source_code": "print(1)"},
    )
    assert ok_hdr.status_code == 200
    assert ok_hdr.json()["stdout"] == "ok"


def test_sec07_digest_verification_and_non_root_fallback(monkeypatch):
    py_spec = LANGUAGE_REGISTRY["python"]
    assert py_spec.docker_digest.startswith("sha256:")
    assert py_spec.pinned_image_ref == f"python:3.13-slim@{py_spec.docker_digest}"

    monkeypatch.setenv("COMPILER_VERIFY_IMAGE_DIGESTS", "true")
    monkeypatch.setattr(
        "app.services.languages.subprocess.run",
        lambda *_a, **_kw: subprocess.CompletedProcess(
            [], 0, json.dumps([{"Id": py_spec.docker_digest, "Os": "linux", "Architecture": "amd64", "RepoDigests": [py_spec.pinned_image_ref]}]).encode(), b""
        ),
    )
    assert is_docker_image_local("python:3.13-slim", expected_digest=py_spec.docker_digest) is True

    # Mismatched digest or wrong arch fails closed
    monkeypatch.setattr(
        "app.services.languages.subprocess.run",
        lambda *_a, **_kw: subprocess.CompletedProcess(
            [], 0, json.dumps([{"Id": "sha256:bad", "Os": "linux", "Architecture": "amd64", "RepoDigests": ["python@sha256:bad"]}]).encode(), b""
        ),
    )
    assert is_docker_image_local("python:3.13-slim", expected_digest=py_spec.docker_digest) is False

    # Simulate UID 0 (Docker container root) falling back to unprivileged sandbox UID/GID
    monkeypatch.setattr(executor.os, "getuid", lambda: 0, raising=False)
    monkeypatch.setattr(executor.os, "getgid", lambda: 0, raising=False)
    cmd = executor._build_docker_command("compiler-uid-test", "256m", "/tmp/w", "python:3.13-slim", ["python", "main.py"])
    assert cmd[cmd.index("--user") + 1] == "65534:65534"


def test_build_artifact_quota_and_symlink_rejection(tmp_path):
    ok_file = tmp_path / "app"
    ok_file.write_bytes(b"abc")
    executor._validate_build_artifacts(str(tmp_path))

    ext = tmp_path / "outside.txt"
    ext.write_text("ext")
    link = tmp_path / "bad_link"
    try:
        os.symlink(str(ext), str(link))
    except OSError:
        if os.name == "nt":
            pytest.skip("Symlink creation requires elevated privilege on Windows")
        raise
    with pytest.raises(ValueError, match="Symlinks"):
        executor._validate_build_artifacts(str(tmp_path))
    link.unlink()

    # Over byte quota fails cleanly
    huge = tmp_path / "huge.bin"
    huge.write_bytes(b"a" * (executor.MAX_COMPILE_BUILD_BYTES + 1))
    with pytest.raises(ValueError, match="exceeded quota"):
        executor._validate_build_artifacts(str(tmp_path))


def test_sec05_orphan_reaper_protects_active_and_uncertain_daemon(tmp_path, monkeypatch):
    # Daemon unavailable skips all workspace deletion
    monkeypatch.setattr(
        "app.services.orphan_recovery.subprocess.run",
        lambda *_a, **_kw: (_ for _ in ()).throw(FileNotFoundError("no docker")),
    )
    stale_dir = tmp_path / "compiler_stale1"
    stale_dir.mkdir()
    old_ts = time.time() - 500
    os.utime(stale_dir, (old_ts, old_ts))
    res_down = reconcile_orphans(workspace_root=str(tmp_path), grace_seconds=60.0)
    assert res_down["daemon_available"] == 0
    assert res_down["workspaces_removed"] == 0
    assert stale_dir.exists()

    # Active exec and active workspace protected; stale container & orphan cleaned
    active_dir = tmp_path / "compiler_active1"
    active_dir.mkdir()
    os.utime(active_dir, (old_ts, old_ts))
    recent_dir = tmp_path / "compiler_recent1"
    recent_dir.mkdir()

    removed_containers = []

    def fake_run(cmd, **_kwargs):
        if cmd[:2] == ["docker", "ps"]:
            lines = [
                json.dumps({
                    "Names": "compiler-active-run",
                    "Labels": f"{MANAGED_LABEL_KEY}=true,com.codespacce.component={COMPONENT_LABEL_VALUE},{EXEC_ID_LABEL_KEY}=exec-active,{WORKSPACE_ID_LABEL_KEY}=compiler_active1,{INSTANCE_LABEL_KEY}={SERVICE_INSTANCE_ID},com.codespacce.created_at={int(old_ts)}",
                }),
                json.dumps({
                    "Names": "compiler-orphan-run",
                    "Labels": f"{MANAGED_LABEL_KEY}=true,com.codespacce.component={COMPONENT_LABEL_VALUE},{EXEC_ID_LABEL_KEY}=exec-dead,{WORKSPACE_ID_LABEL_KEY}=compiler_stale1,{INSTANCE_LABEL_KEY}={SERVICE_INSTANCE_ID},com.codespacce.created_at={int(old_ts)}",
                }),
            ]
            return subprocess.CompletedProcess(cmd, 0, "\n".join(lines) + "\n", "")
        if cmd[:3] == ["docker", "rm", "-f"]:
            removed_containers.append(cmd[3])
            return subprocess.CompletedProcess(cmd, 0, "", "")
        return subprocess.CompletedProcess(cmd, 0, "", "")

    monkeypatch.setattr("app.services.orphan_recovery.subprocess.run", fake_run)
    with track_active_execution("exec-active", "compiler_active1"):
        res_ok = reconcile_orphans(workspace_root=str(tmp_path), grace_seconds=60.0)

    assert removed_containers == ["compiler-orphan-run"]
    assert res_ok["containers_removed"] == 1
    assert res_ok["containers_skipped"] == 1
    assert res_ok["workspaces_removed"] == 1
    assert not stale_dir.exists()
    assert active_dir.exists()
    assert recent_dir.exists()


@pytest.mark.docker
def test_sec03_mf004_readonly_workspace_and_build_isolation_docker():
    # Interpreted container cannot write to host /workspace
    py_res = client.post(
        "/execute",
        json={
            "language": "python",
            "source_code": (
                "try:\n"
                "    open('/workspace/bomb.bin', 'wb').write(b'x' * 1024)\n"
                "    print('WROTE')\n"
                "except OSError as e:\n"
                "    print('BLOCKED_RO', e.errno)\n"
            ),
        },
    ).json()
    assert py_res["status"] == "accepted"
    assert "BLOCKED_RO" in py_res["stdout"]
    assert isinstance(py_res["memory"], int) and py_res["memory"] > 0

    # Compiled multi-file binary cannot mutate /workspace or __codespacce_build__ at runtime
    c_res = client.post(
        "/execute",
        json={
            "language": "c",
            "entry_point": "main.c",
            "files": [
                {
                    "path": "main.c",
                    "content": (
                        '#include <stdio.h>\n'
                        'int main() {\n'
                        '  FILE *f1 = fopen("/workspace/main.c", "w");\n'
                        '  FILE *f2 = fopen("/workspace/__codespacce_build__/tamper", "w");\n'
                        '  printf("src=%d build=%d\\n", f1 == NULL, f2 == NULL);\n'
                        '  return 0;\n'
                        '}\n'
                    ),
                }
            ],
        },
    ).json()
    assert c_res["status"] == "accepted"
    assert c_res["stdout"].strip() == "src=1 build=1"
