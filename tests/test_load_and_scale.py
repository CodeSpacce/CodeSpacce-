"""Concurrency and bounded load tests verifying queue stability and zero resource leaks (4.G / 4.J)."""

from concurrent.futures import ThreadPoolExecutor
import glob
import subprocess

from fastapi.testclient import TestClient
import pytest

from app.main import app

client = TestClient(app)


def test_unit_concurrent_burst_load_stability(monkeypatch):
    def fast_py(src, stdin):
        return {
            "status": "accepted",
            "stdout": f"{src}:{stdin}",
            "stderr": "",
            "compile_output": "",
            "time": 0.005,
            "memory": None,
        }

    monkeypatch.setattr("app.routes.execution.execute_python", fast_py)

    def _hit(idx: int):
        resp = client.post(
            "/execute",
            json={"language": "python", "source_code": f"v={idx}", "stdin": str(idx)},
        )
        return resp.status_code, resp.json()["stdout"]

    with ThreadPoolExecutor(max_workers=12) as pool:
        results = list(pool.map(_hit, range(24)))

    assert all(code == 200 for code, _ in results)
    assert [out for _, out in results] == [f"v={i}:{i}" for i in range(24)]
    q = client.get("/queue/status").json()
    assert q["active_executions"] == 0


@pytest.mark.docker
def test_real_docker_sustained_load_burst_and_clean_teardown():
    payloads = [
        {"language": "python", "source_code": "print(sum(range(10)))"},
        {"language": "javascript", "source_code": "console.log(40 + 5);"},
        {"language": "php", "source_code": "<?php echo 40 + 5;"},
        {"language": "ruby", "source_code": "puts 40 + 5"},
    ] * 3  # 12 real Docker containers competing across 4 semaphore slots

    def _run_one(item):
        resp = client.post("/execute", json=item)
        assert resp.status_code == 200
        return resp.json()

    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(_run_one, payloads))

    assert len(results) == 12
    assert all(r["status"] == "accepted" for r in results)
    assert [r["stdout"].strip() for r in results] == ["45"] * 12

    ps = subprocess.run(
        ["docker", "ps", "-a", "--filter", "name=compiler-", "--format", "{{.Names}}"],
        capture_output=True,
        text=True,
        check=True,
    )
    assert ps.stdout.strip() == ""
    assert glob.glob("/tmp/compiler_*") == []
