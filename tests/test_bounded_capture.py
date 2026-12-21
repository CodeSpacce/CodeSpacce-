from concurrent.futures import ThreadPoolExecutor
import io
import subprocess
import sys
import threading
import time

import pytest

import app.services.executor as executor


def _py_cmd(code: str) -> list[str]:
    return [sys.executable, "-c", code]


def test_output_below_exact_and_above_byte_limit():
    below = executor._run_bounded_docker(
        _py_cmd("import sys; sys.stdout.buffer.write(b'a' * 100)"),
        max_output_bytes=128,
        chunk_bytes=16,
    )
    assert below.returncode == 0
    assert len(below.stdout) == 100
    assert below.stdout_truncated is False
    assert below.stdout_bytes_observed == 100

    exact = executor._run_bounded_docker(
        _py_cmd("import sys; sys.stdout.buffer.write(b'b' * 128)"),
        max_output_bytes=128,
        chunk_bytes=16,
    )
    assert exact.returncode == 0
    assert len(exact.stdout) == 128
    assert exact.stdout_truncated is False
    assert exact.stdout_bytes_observed == 128

    plus_one = executor._run_bounded_docker(
        _py_cmd("import sys; sys.stdout.buffer.write(b'c' * 129)"),
        max_output_bytes=128,
        chunk_bytes=16,
    )
    assert plus_one.returncode == 0
    assert len(plus_one.stdout) == 128
    assert plus_one.stdout_truncated is True
    assert plus_one.stdout_bytes_observed == 129


def test_controlled_output_exceeding_default_one_mib_cap():
    total = 2 * executor.MAX_OUTPUT_BYTES
    res = executor._run_bounded_docker(
        _py_cmd(f"import sys; sys.stdout.buffer.write(b'X' * {total})"),
        timeout_seconds=10.0,
    )
    assert res.returncode == 0
    assert res.stdout_truncated is True
    assert res.stdout_bytes_observed == total
    assert len(res.stdout.encode("utf-8")) == executor.MAX_OUTPUT_BYTES


def test_asymmetric_simultaneous_and_empty_streams():
    empty = executor._run_bounded_docker(_py_cmd("pass"))
    assert empty.returncode == 0
    assert empty.stdout == ""
    assert empty.stderr == ""
    assert empty.stdout_truncated is False
    assert empty.stderr_truncated is False

    large_out = executor._run_bounded_docker(
        _py_cmd("import sys; sys.stdout.buffer.write(b'O' * 2048); sys.stderr.buffer.write(b'E')"),
        max_output_bytes=512,
        chunk_bytes=64,
    )
    assert large_out.stdout_truncated is True
    assert len(large_out.stdout) == 512
    assert large_out.stderr == "E"
    assert large_out.stderr_truncated is False

    large_err = executor._run_bounded_docker(
        _py_cmd("import sys; sys.stdout.buffer.write(b'O'); sys.stderr.buffer.write(b'E' * 2048)"),
        max_output_bytes=512,
        chunk_bytes=64,
    )
    assert large_err.stdout == "O"
    assert large_err.stdout_truncated is False
    assert large_err.stderr_truncated is True
    assert len(large_err.stderr) == 512

    simultaneous = executor._run_bounded_docker(
        _py_cmd(
            "import sys\n"
            "for _ in range(300):\n"
            "    sys.stdout.buffer.write(b'1' * 1024)\n"
            "    sys.stderr.buffer.write(b'2' * 1024)\n"
        ),
        max_output_bytes=4096,
        chunk_bytes=512,
    )
    assert simultaneous.returncode == 0
    assert simultaneous.stdout_truncated is True
    assert simultaneous.stderr_truncated is True
    assert len(simultaneous.stdout) == 4096
    assert len(simultaneous.stderr) == 4096
    assert simultaneous.stdout_bytes_observed == 300 * 1024
    assert simultaneous.stderr_bytes_observed == 300 * 1024


def test_compile_output_truncation_and_char_marker():
    compile_res = executor._BoundedProcessResult(
        returncode=1,
        stdout="S" * 500,
        stderr="E" * (executor.MAX_OUTPUT_CHARS + 100),
        stdout_truncated=False,
        stderr_truncated=True,
    )
    combined = executor._combine_compile_output(compile_res)
    assert combined.endswith("...[output truncated]")
    assert len(combined) == executor.MAX_OUTPUT_CHARS + len("\n...[output truncated]")

    byte_truncated_only = executor._truncate_output("🔥" * 100, byte_truncated=True)
    assert byte_truncated_only.endswith("...[output truncated]")


def test_encoding_unicode_split_chunks_and_boundary_cuts():
    # Hindi + Gujarati + Emoji multibyte UTF-8 split across 7-byte read chunks
    sample = "नमस्ते નમસ્તે 🔥🚀"
    raw = sample.encode("utf-8")
    res = executor._run_bounded_docker(
        _py_cmd(f"import sys; sys.stdout.buffer.write({raw!r})"),
        max_output_bytes=4096,
        chunk_bytes=7,
    )
    assert res.returncode == 0
    assert res.stdout == sample
    assert "\ufffd" not in res.stdout

    # Multibyte character cut mid-sequence at max_output_bytes boundary
    emoji_bytes = "🔥".encode("utf-8") * 10  # 40 bytes total
    cut = executor._run_bounded_docker(
        _py_cmd(f"import sys; sys.stdout.buffer.write({emoji_bytes!r})"),
        max_output_bytes=10,  # 2 complete emojis (8 bytes) + half of 3rd emoji
        chunk_bytes=4,
    )
    assert cut.stdout_truncated is True
    assert cut.stdout.startswith("🔥🔥")
    assert cut.stdout.endswith("\ufffd")

    # Invalid UTF-8 on stderr
    bad_err = executor._run_bounded_docker(
        _py_cmd("import sys; sys.stderr.buffer.write(b'\\xff\\xfebad-err\\n')"),
    )
    assert "bad-err" in bad_err.stderr
    assert "\ufffd" in bad_err.stderr


def test_stdin_deadlock_prevention_early_exit_unread_and_broken_pipe(monkeypatch):
    large_stdin = "hello\n" * 35_000  # ~210 KiB > Linux 64 KiB pipe buffer

    early_exit = executor._run_bounded_docker(
        _py_cmd("import sys; sys.exit(0)"),
        input_text=large_stdin,
        timeout_seconds=5.0,
    )
    assert early_exit.returncode == 0

    unread = executor._run_bounded_docker(
        _py_cmd("import time; time.sleep(0.05); print('done')"),
        input_text=large_stdin,
        timeout_seconds=5.0,
    )
    assert unread.returncode == 0
    assert unread.stdout.strip() == "done"

    nonzero = executor._run_bounded_docker(
        _py_cmd("import sys; print('out'); sys.stderr.write('err'); sys.exit(7)"),
    )
    assert nonzero.returncode == 7
    assert nonzero.stdout.strip() == "out"
    assert nonzero.stderr == "err"

    # Explicit BrokenPipeError on writer
    class BrokenWriter:
        def write(self, _data):
            raise BrokenPipeError("broken pipe")

        def close(self):
            pass

    errors = []
    executor._write_bounded_stdin(BrokenWriter(), b"abc", 2, errors)
    assert errors == []


def test_timeouts_startup_failures_and_reader_errors(monkeypatch):
    with pytest.raises(subprocess.TimeoutExpired):
        executor._run_bounded_docker(
            _py_cmd("import sys, time\nwhile True:\n sys.stdout.write('x\\n'); sys.stdout.flush(); time.sleep(0.02)"),
            timeout_seconds=0.25,
        )

    with pytest.raises(subprocess.TimeoutExpired):
        executor._run_bounded_docker(
            _py_cmd("import time; time.sleep(5)"),
            input_text="A" * 300_000,
            timeout_seconds=0.25,
        )

    with pytest.raises(FileNotFoundError):
        executor._run_bounded_docker(["/nonexistent-compiler-binary-phase11"])

    # Stream reader failure propagates and cleans up without leaking semaphore
    class FailingStream:
        def read(self, _n):
            raise RuntimeError("boom in reader")

        def close(self):
            pass

    class ReaderFailPopen:
        def __init__(self, command, **_kwargs):
            self.pid = 999999
            self.stdin = io.BytesIO()
            self.stdout = FailingStream()
            self.stderr = io.BytesIO(b"")
            self.killed = False

        def wait(self, timeout=None):
            return 0

        def kill(self):
            self.killed = True

    monkeypatch.setattr(executor.subprocess, "Popen", ReaderFailPopen)
    resp = executor.execute_python("print(1)")
    assert resp["status"] == "internal_error"
    assert resp["stderr"] == "Unexpected execution service error."
    # All 4 semaphore slots must still be available
    acquired = [executor._execution_semaphore.acquire(blocking=False) for _ in range(executor.MAX_CONCURRENT_EXECUTIONS)]
    try:
        assert all(acquired)
    finally:
        for ok in acquired:
            if ok:
                executor._execution_semaphore.release()


def test_writer_error_releases_semaphore(monkeypatch):
    class FailingStdin:
        def write(self, _data):
            raise RuntimeError("boom in writer")

        def close(self):
            pass

    class FailingWriterPopen:
        def __init__(self, command, **_kwargs):
            self.pid = 999999
            self.stdin = FailingStdin()
            self.stdout = io.BytesIO(b"")
            self.stderr = io.BytesIO(b"")

        def wait(self, timeout=None):
            return 0

        def kill(self):
            pass

    monkeypatch.setattr(executor.subprocess, "Popen", FailingWriterPopen)
    resp = executor.execute_python("print(1)", stdin="some input")
    assert resp["status"] == "internal_error"
    acquired = [executor._execution_semaphore.acquire(blocking=False) for _ in range(executor.MAX_CONCURRENT_EXECUTIONS)]
    try:
        assert all(acquired)
    finally:
        for ok in acquired:
            if ok:
                executor._execution_semaphore.release()


def test_concurrent_bounded_captures_and_no_thread_leaks():
    baseline_threads = threading.active_count()

    def run_one(idx: int):
        return executor._run_bounded_docker(
            _py_cmd(f"import sys; sys.stdout.buffer.write(b'out-{idx}-' * 10000); sys.stderr.buffer.write(b'err-{idx}-' * 100)"),
            max_output_bytes=8192,
            chunk_bytes=1024,
        )

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(run_one, range(4)))

    assert all(r.returncode == 0 and r.stdout_truncated and len(r.stdout) == 8192 for r in results)

    # Also test repeated timeouts do not accumulate threads
    for _ in range(2):
        with pytest.raises(subprocess.TimeoutExpired):
            executor._run_bounded_docker(_py_cmd("import time; time.sleep(5)"), timeout_seconds=0.15)

    deadline = time.monotonic() + 2.0
    while threading.active_count() > baseline_threads and time.monotonic() < deadline:
        time.sleep(0.02)
    assert threading.active_count() <= baseline_threads
