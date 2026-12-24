"""Real Docker container escape and privilege-escalation regression tests (SEC-01/02/03)."""

from concurrent.futures import ThreadPoolExecutor

from fastapi.testclient import TestClient
import pytest

from app.main import app
from app.services.executor import execute_c, execute_python

pytestmark = pytest.mark.docker


def test_docker_socket_and_host_files_unreachable():
    code = """
import os
probes = [
    "/var/run/docker.sock",
    "/run/docker.sock",
    "/proc/sysrq-trigger",
]
for path in probes:
    print(path, "exists=" + str(os.path.exists(path)))
try:
    with open("/proc/sysrq-trigger", "w") as f:
        f.write("h")
    print("sysrq_write=UNEXPECTED_OK")
except OSError as exc:
    print("sysrq_write=BLOCKED", exc.errno)
try:
    with open("/etc/shadow", "r") as f:
        print("shadow=UNEXPECTED_OK", len(f.read()))
except OSError as exc:
    print("shadow=BLOCKED", exc.errno)
"""
    res = execute_python(code)
    assert res["status"] == "accepted"
    out = res["stdout"]
    assert "/var/run/docker.sock exists=False" in out
    assert "/run/docker.sock exists=False" in out
    assert "sysrq_write=BLOCKED" in out
    assert "shadow=BLOCKED" in out
    assert "UNEXPECTED_OK" not in out


def test_capabilities_nonroot_and_no_new_privs():
    code = """
import os
print("euid", os.geteuid(), "egid", os.getegid())
with open("/proc/self/status", "r") as f:
    for line in f:
        if line.startswith(("CapInh:", "CapPrm:", "CapEff:", "NoNewPrivs:")):
            print(line.strip())
"""
    res = execute_python(code)
    assert res["status"] == "accepted"
    out = res["stdout"]
    assert "euid 0 " not in out
    assert "egid 0" not in out
    assert "CapInh:\t0000000000000000" in out
    assert "CapPrm:\t0000000000000000" in out
    assert "CapEff:\t0000000000000000" in out
    assert "NoNewPrivs:\t1" in out


def test_privilege_escalation_syscalls_blocked_in_c():
    c_code = r"""
#define _GNU_SOURCE
#include <errno.h>
#include <sched.h>
#include <stdio.h>
#include <sys/mount.h>
#include <sys/ptrace.h>
#include <unistd.h>

int main(void) {
    errno = 0;
    int r_setuid = setuid(0);
    printf("setuid0=%d errno=%d\n", r_setuid, errno);

    errno = 0;
    int r_mount = mount("tmpfs", "/tmp", "tmpfs", 0, "");
    printf("mount=%d errno=%d\n", r_mount, errno);

    errno = 0;
    int r_chroot = chroot("/tmp");
    printf("chroot=%d errno=%d\n", r_chroot, errno);

    errno = 0;
    int r_unshare = unshare(CLONE_NEWUSER);
    printf("unshare=%d errno=%d\n", r_unshare, errno);

    errno = 0;
    long r_ptrace = ptrace(PTRACE_ATTACH, 1, NULL, NULL);
    printf("ptrace_pid1=%ld errno=%d\n", r_ptrace, errno);
    return 0;
}
"""
    res = execute_c(c_code)
    assert res["status"] == "accepted"
    out = res["stdout"]
    assert "setuid0=-1" in out
    assert "mount=-1" in out
    assert "chroot=-1" in out
    assert "unshare=-1" in out
    assert "ptrace_pid1=-1" in out


def test_network_isolation_ipv4_ipv6_udp_and_raw_sockets():
    code = """
import socket

for label, family, socktype, addr in [
    ("tcp4", socket.AF_INET, socket.SOCK_STREAM, ("1.1.1.1", 80)),
    ("udp4", socket.AF_INET, socket.SOCK_DGRAM, ("8.8.8.8", 53)),
    ("tcp6", socket.AF_INET6, socket.SOCK_STREAM, ("2606:4700:4700::1111", 80)),
]:
    try:
        s = socket.socket(family, socktype)
        s.settimeout(1.0)
        s.connect(addr)
        if socktype == socket.SOCK_DGRAM:
            s.send(b"probe")
        print(label, "UNEXPECTED_OK")
        s.close()
    except OSError as exc:
        print(label, "BLOCKED", exc.errno)

try:
    raw = socket.socket(socket.AF_INET, socket.SOCK_RAW, socket.IPPROTO_ICMP)
    print("raw UNEXPECTED_OK")
    raw.close()
except OSError as exc:
    print("raw BLOCKED", exc.errno)
"""
    res = execute_python(code)
    assert res["status"] == "accepted"
    out = res["stdout"]
    assert "tcp4 BLOCKED" in out
    assert "udp4 BLOCKED" in out
    assert "tcp6 BLOCKED" in out
    assert "raw BLOCKED" in out
    assert "UNEXPECTED_OK" not in out


def test_cross_container_isolation_and_no_host_secret_leakage(monkeypatch):
    monkeypatch.setenv("COMPILER_INTERNAL_TOKEN", "top-secret-internal-token-test")
    monkeypatch.setenv("JWT_SECRET_KEY", "top-secret-jwt-test")
    monkeypatch.setenv("DATABASE_URL", "postgresql://user:pass@localhost/secretdb")

    code_a = """
import os, time
with open("/tmp/cross_probe.txt", "w") as f:
    f.write("secret-from-container-a")
print("env_keys", sorted(k for k in os.environ if "TOKEN" in k or "SECRET" in k or "DATABASE" in k))
time.sleep(0.35)
"""
    code_b = """
import os, time
time.sleep(0.15)
print("probe_exists", os.path.exists("/tmp/cross_probe.txt"))
print("env_keys", sorted(k for k in os.environ if "TOKEN" in k or "SECRET" in k or "DATABASE" in k))
"""
    with ThreadPoolExecutor(max_workers=2) as pool:
        fut_a = pool.submit(execute_python, code_a)
        fut_b = pool.submit(execute_python, code_b)
        res_a = fut_a.result()
        res_b = fut_b.result()

    assert res_a["status"] == "accepted"
    assert res_b["status"] == "accepted"
    assert "env_keys []" in res_a["stdout"]
    assert "env_keys []" in res_b["stdout"]
    assert "probe_exists False" in res_b["stdout"]


def test_compiled_runtime_cannot_mutate_workspace_or_build_artifacts():
    with TestClient(app) as client:
        resp = client.post(
            "/execute",
            json={
                "language": "cpp",
                "entry_point": "main.cpp",
                "files": [
                    {
                        "path": "main.cpp",
                        "content": r"""
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <unistd.h>

int main() {
    int f1 = open("/workspace/main.cpp", O_WRONLY | O_APPEND);
    printf("write_src=%d errno=%d\n", f1, errno);
    int f2 = open("/workspace/__codespacce_build__/tamper", O_WRONLY | O_CREAT, 0600);
    printf("write_build=%d errno=%d\n", f2, errno);
    return 0;
}
""",
                    }
                ],
            },
        )
    assert resp.status_code == 200
    res = resp.json()
    assert res["status"] == "accepted"
    assert "write_src=-1" in res["stdout"]
    assert "write_build=-1" in res["stdout"]
