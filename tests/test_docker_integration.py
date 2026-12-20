import glob
import os
import subprocess
from concurrent.futures import ThreadPoolExecutor

import pytest

from app.services.executor import execute_c, execute_cpp, execute_java, execute_python

pytestmark = pytest.mark.docker


def test_docker_security_isolation():
    probe = """
import os, socket
print("uid_gid", os.getuid(), os.getgid())
with open("/proc/self/status") as f:
    for line in f:
        if line.startswith(("CapEff:", "NoNewPrivs:")):
            print(line.strip())
try:
    with open("/etc/ro_probe", "w") as f:
        f.write("x")
    print("ro_write ok")
except OSError as e:
    print("ro_write blocked", e.errno)
try:
    s = socket.socket()
    s.settimeout(1)
    s.connect(("1.1.1.1", 80))
    print("net ok")
except OSError as e:
    print("net blocked", e.errno)
"""
    res = execute_python(probe)
    assert res["status"] == "accepted"
    out = res["stdout"]
    assert f"uid_gid {os.getuid()} {os.getgid()}" in out
    assert "CapEff:\t0000000000000000" in out
    assert "NoNewPrivs:\t1" in out
    assert "ro_write blocked" in out
    assert "net blocked" in out


def test_docker_memory_limit_enforced_without_swap():
    mem_code = """
data = bytearray(300 * 1024 * 1024)
for i in range(0, len(data), 4096):
    data[i] = 1
print("survived")
"""
    res = execute_python(mem_code)
    assert res["status"] == "runtime_error"
    assert "survived" not in res["stdout"]


def test_docker_tmpfs_size_limit():
    tmp_code = """
try:
    with open("/tmp/big", "wb") as f:
        f.write(b"x" * (80 * 1024 * 1024))
    print("unexpected")
except OSError as e:
    print("tmp_blocked", e.errno)
"""
    res = execute_python(tmp_code)
    assert res["status"] == "accepted"
    assert "tmp_blocked" in res["stdout"]


def test_docker_pids_limit():
    pids_code = """
import subprocess
procs = []
try:
    for _ in range(80):
        procs.append(subprocess.Popen(["sleep", "5"]))
    print("unexpected")
except OSError:
    print("pids_blocked", len(procs))
finally:
    for p in procs:
        p.kill()
"""
    res = execute_python(pids_code)
    assert res["status"] == "accepted"
    assert "pids_blocked" in res["stdout"]


def test_docker_cleanup_after_timeout_and_concurrent_executions():
    tasks = [
        (execute_python, "print('py:' + input())", "u1\n"),
        (execute_c, '#include <stdio.h>\nint main(){ char s[16]; scanf("%15s", s); printf("c:%s", s); return 0; }', "u2\n"),
        (execute_cpp, '#include <iostream>\n#include <string>\nint main(){ std::string s; std::cin >> s; std::cout << "cpp:" << s; }', "u3\n"),
        (execute_java, 'import java.util.Scanner;\npublic class Main { public static void main(String[] args){ Scanner sc = new Scanner(System.in); System.out.println("java:" + sc.nextLine()); } }', "u4\n"),
        (execute_python, "while True:\n    pass", ""),
    ]

    with ThreadPoolExecutor(max_workers=5) as pool:
        futures = [pool.submit(fn, code, inp) for fn, code, inp in tasks]
        results = [f.result() for f in futures]

    assert results[0]["status"] == "accepted"
    assert results[0]["stdout"].strip() == "py:u1"
    assert results[1]["status"] == "accepted"
    assert results[1]["stdout"].strip() == "c:u2"
    assert results[2]["status"] == "accepted"
    assert results[2]["stdout"].strip() == "cpp:u3"
    assert results[3]["status"] == "accepted"
    assert results[3]["stdout"].strip() == "java:u4"
    assert results[4]["status"] == "time_limit_exceeded"

    ps = subprocess.run(
        ["docker", "ps", "-a", "--filter", "name=compiler-", "--format", "{{.Names}}"],
        capture_output=True,
        text=True,
        check=True,
    )
    assert ps.stdout.strip() == ""
    assert glob.glob("/tmp/compiler_*") == []
