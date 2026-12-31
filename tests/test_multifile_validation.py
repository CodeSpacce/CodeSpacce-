"""Unit validation and workspace security tests for Phase 5 multi-file execution."""

from concurrent.futures import ThreadPoolExecutor
import io
import os
import subprocess
from threading import Barrier
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.main import app
import app.routes.execution as execution_route
from app.schemas.execution import ExecutionRequest
import app.services.executor as executor
from app.services.languages import LANGUAGE_REGISTRY
from app.services.project_workspace import (
    BUILD_DIR_NAME,
    MAX_PROJECT_BYTES,
    MAX_PROJECT_DIRECTORY_DEPTH,
    MAX_PROJECT_FILES,
    MAX_PROJECT_FILE_BYTES,
    MAX_PROJECT_PATH_BYTES,
    build_project_commands,
    materialize_project_workspace,
    validate_language_project,
    validate_project_submission,
    validate_relative_path,
)

client = TestClient(app)


def test_single_file_and_multifile_mode_dispatch(monkeypatch):
    def fake_py(src, stdin):
        return {"status": "accepted", "stdout": f"single:{src}:{stdin}", "stderr": "", "compile_output": "", "time": 0.1, "memory": None}

    monkeypatch.setattr(execution_route, "execute_python", fake_py)
    r1 = client.post("/execute", json={"language": "python", "source_code": "print(1)", "stdin": "x"})
    assert r1.status_code == 200
    assert r1.json()["stdout"] == "single:print(1):x"

    captured = {}

    def fake_project(lang, project, stdin):
        captured["lang"] = lang
        captured["project"] = project
        captured["stdin"] = stdin
        return {"status": "accepted", "stdout": "8\n", "stderr": "", "compile_output": "", "time": 0.2, "memory": None}

    monkeypatch.setattr(execution_route, "execute_project", fake_project)
    r2 = client.post(
        "/execute",
        json={
            "language": "python",
            "entry_point": "main.py",
            "files": [
                {"path": "main.py", "content": "from utils import add\nprint(add(5, 3))"},
                {"path": "utils.py", "content": "def add(a, b): return a + b"},
            ],
            "stdin": "in",
        },
    )
    assert r2.status_code == 200
    assert r2.json()["stdout"] == "8\n"
    assert captured["lang"] == "python"
    assert captured["project"].entry_point == "main.py"
    assert len(captured["project"].files) == 2
    assert captured["stdin"] == "in"


@pytest.mark.parametrize(
    "payload",
    [
        {"language": "python"},
        {"language": "python", "source_code": "print(1)", "files": [{"path": "main.py", "content": "print(1)"}], "entry_point": "main.py"},
        {"language": "python", "source_code": "print(1)", "entry_point": "main.py"},
        {"language": "python", "files": [], "entry_point": "main.py"},
        {"language": "python", "files": [{"path": "main.py", "content": "print(1)"}]},
        {"language": "python", "entry_point": "", "files": [{"path": "main.py", "content": "print(1)"}]},
        {"language": "python", "entry_point": "missing.py", "files": [{"path": "main.py", "content": "print(1)"}]},
        {"language": "python", "entry_point": "main.c", "files": [{"path": "main.c", "content": "int main(){}"}]},
    ],
)
def test_multifile_mode_and_entrypoint_validation_rejects_422(payload):
    resp = client.post("/execute", json=payload)
    assert resp.status_code == 422


def test_multifile_unsupported_language_returns_400():
    resp = client.post(
        "/execute",
        json={
            "language": "rust",
            "entry_point": "main.rs",
            "files": [{"path": "main.rs", "content": 'fn main() { println!("hi"); }'}],
        },
    )
    assert resp.status_code == 400


@pytest.mark.parametrize(
    "bad_path",
    [
        "",
        "   ",
        " main.py",
        "main.py ",
        "/etc/passwd",
        "../secret.py",
        "src/../../secret.py",
        "./main.py",
        "src/./utils.py",
        "C:main.py",
        "C:\\main.py",
        "//server/share/main.py",
        "src\\main.py",
        "main\x00.py",
        "main\n.py",
        "src//main.py",
        "src/",
        "src/a/b/c/d/e/f/too_deep.py",
        "a" * (MAX_PROJECT_PATH_BYTES + 1),
        "CON.py",
        "src/nul.txt",
        ".git/config",
        f"{BUILD_DIR_NAME}/app",
        f"sub/{BUILD_DIR_NAME}/x.py",
        "-rf.py",
        "src/-DFOO.c",
        "foo.",
    ],
)
def test_invalid_relative_paths_rejected(bad_path):
    with pytest.raises(ValueError):
        validate_relative_path(bad_path)

    resp = client.post(
        "/execute",
        json={
            "language": "python",
            "entry_point": "main.py",
            "files": [
                {"path": "main.py", "content": "print(1)"},
                {"path": bad_path, "content": "x = 1"},
            ],
        },
    )
    assert resp.status_code == 422


def test_valid_boundary_depth_and_path_bytes_accepted():
    ok_depth = "/".join(["d"] * MAX_PROJECT_DIRECTORY_DEPTH) + "/ok.py"
    assert validate_relative_path(ok_depth) == ok_depth

    ok_bytes_path = "a" * (MAX_PROJECT_PATH_BYTES - 3) + ".py"
    assert len(ok_bytes_path.encode("utf-8")) == MAX_PROJECT_PATH_BYTES
    assert validate_relative_path(ok_bytes_path) == ok_bytes_path


@pytest.mark.parametrize(
    "files",
    [
        [
            {"path": "main.py", "content": "print(1)"},
            {"path": "main.py", "content": "print(2)"},
        ],
        [
            {"path": "main.py", "content": "print(1)"},
            {"path": "Utils.py", "content": "x=1"},
            {"path": "utils.py", "content": "x=2"},
        ],
        [
            {"path": "main.py", "content": "print(1)"},
            {"path": "caf\u00e9.py", "content": "x=1"},
            {"path": "cafe\u0301.py", "content": "x=2"},
        ],
        [
            {"path": "main.py", "content": "print(1)"},
            {"path": "src", "content": "not a dir"},
            {"path": "src/helper.py", "content": "x=1"},
        ],
        [
            {"path": "main.py", "content": "print(1)"},
            {"path": "SRC/helper.py", "content": "x=1"},
            {"path": "src", "content": "conflict"},
        ],
        [
            {"path": "SRC/a.py", "content": "print(1)"},
            {"path": "src/b.py", "content": "x=2"},
        ],
        [
            {"path": "src/b.py", "content": "x=2"},
            {"path": "SRC/a.py", "content": "print(1)"},
        ],
        [
            {"path": "caf\u00e9/a.py", "content": "print(1)"},
            {"path": "cafe\u0301/b.py", "content": "x=2"},
        ],
        [
            {"path": "cafe\u0301/b.py", "content": "x=2"},
            {"path": "caf\u00e9/a.py", "content": "print(1)"},
        ],
        [
            {"path": "main.py", "content": "print(1)"},
            {"path": "caf\u00e9", "content": "file"},
            {"path": "cafe\u0301/b.py", "content": "x=2"},
        ],
        [
            {"path": "main.py", "content": "print(1)"},
            {"path": "cafe\u0301/b.py", "content": "x=2"},
            {"path": "caf\u00e9", "content": "file"},
        ],
        [
            {"path": "src/Utils/a.py", "content": "print(1)"},
            {"path": "src/utils/b.py", "content": "x=2"},
        ],
        [
            {"path": "src/caf\u00e9/a.py", "content": "print(1)"},
            {"path": "src/cafe\u0301/b.py", "content": "x=2"},
        ],
        [
            {"path": "main.py", "content": "print(1)"},
            {"path": "__CoDeSpAcCe_BuIlD__/x.py", "content": "x=2"},
        ],
    ],
)
def test_duplicate_case_unicode_and_file_dir_collisions_rejected(files):
    entry = "main.py" if any(f["path"] == "main.py" for f in files) else files[0]["path"]
    resp = client.post(
        "/execute",
        json={"language": "python", "entry_point": entry, "files": files},
    )
    assert resp.status_code == 422


@pytest.mark.parametrize(
    "entry,files",
    [
        (
            "src/a.py",
            [("src/a.py", "print(1)"), ("src/b.py", "x = 2")],
        ),
        (
            "src/a.py",
            [("src/a.py", "print(1)"), ("lib/b.py", "x = 2"), ("src/nested/c.py", "y = 3")],
        ),
        (
            "caf\u00e9/a.py",
            [("caf\u00e9/a.py", "print(1)"), ("caf\u00e9/b.py", "x = 2"), ("\u03b1.py", "z = 3")],
        ),
    ],
)
def test_valid_shared_and_distinct_directories_accepted(entry, files):
    validated, norm_entry, _ = validate_project_submission(entry, files)
    assert norm_entry == entry
    assert len(validated) == len(files)


def test_unknown_fields_legacy_compatibility_and_multifile_rejection(monkeypatch):
    def fake_py(src, stdin):
        return {"status": "accepted", "stdout": "ok", "stderr": "", "compile_output": "", "time": 0.1, "memory": None}

    monkeypatch.setattr(execution_route, "execute_python", fake_py)

    # Legacy single-file extra fields remain ignored (`extra="ignore"`) without persisting on the model
    single_model = ExecutionRequest(
        language="python",
        source_code="print('hi')",
        client_version="1.0",
    )
    assert single_model.model_extra is None
    assert "client_version" not in single_model.model_dump()

    single_null_files = ExecutionRequest(
        language="python",
        source_code="print('hi')",
        files=None,
        client_version="1.0",
    )
    assert single_null_files.model_extra is None

    legacy_resp = client.post(
        "/execute",
        json={
            "language": "python",
            "source_code": "print('hi')",
            "stdin": "",
            "client_version": "1.0",
        },
    )
    assert legacy_resp.status_code == 200
    assert legacy_resp.json()["status"] == "accepted"

    # ProjectFile rejects unknown metadata
    file_extra = client.post(
        "/execute",
        json={
            "language": "python",
            "entry_point": "main.py",
            "files": [{"path": "main.py", "content": "print(1)", "mode": "0755"}],
        },
    )
    assert file_extra.status_code == 422

    # Multi-file ExecutionRequest rejects unsupported top-level metadata pre-validation
    with pytest.raises(ValidationError):
        ExecutionRequest(
            language="python",
            entry_point="main.py",
            files=[],
            command="rm -rf /workspace",
        )

    req_extra = client.post(
        "/execute",
        json={
            "language": "python",
            "entry_point": "main.py",
            "files": [{"path": "main.py", "content": "print(1)"}],
            "command": "rm -rf /workspace",
        },
    )
    assert req_extra.status_code == 422


def test_project_count_utf8_byte_and_encoding_limits():
    # Exceed MAX_PROJECT_FILES (32)
    too_many = [{"path": f"f{i}.py", "content": ""} for i in range(MAX_PROJECT_FILES + 1)]
    r_count = client.post(
        "/execute",
        json={"language": "python", "entry_point": "f0.py", "files": too_many},
    )
    assert r_count.status_code == 422

    # 300,000 4-byte emoji chars = 1,200,000 UTF-8 bytes (> MAX_PROJECT_FILE_BYTES) despite < 1,048,576 chars
    emoji_over = "🔥" * 300_000
    r_utf8_file = client.post(
        "/execute",
        json={
            "language": "python",
            "entry_point": "main.py",
            "files": [{"path": "main.py", "content": emoji_over}],
        },
    )
    assert r_utf8_file.status_code == 422

    # 4 files * 1 MiB = 4 MiB allowed; adding 1 more byte exceeds MAX_PROJECT_BYTES
    one_mib = "A" * MAX_PROJECT_FILE_BYTES
    files_at_cap = [
        ("f0.py", one_mib),
        ("f1.py", one_mib),
        ("f2.py", one_mib),
        ("f3.py", one_mib),
    ]
    v_files, entry, total = validate_project_submission("f0.py", files_at_cap)
    assert total == MAX_PROJECT_BYTES
    assert len(v_files) == 4
    assert entry == "f0.py"

    with pytest.raises(ValueError, match="Total project size"):
        validate_project_submission("f0.py", [*files_at_cap, ("f4.py", "X")])

    # Invalid lone UTF-16 surrogate
    with pytest.raises(ValueError, match="invalid Unicode"):
        validate_project_submission("main.py", [("main.py", "\ud800")])


def test_language_specific_project_validation_rules():
    # Java package / directory mismatch
    v_files, entry, total = validate_project_submission(
        "wrong/App.java",
        [("wrong/App.java", "package com.example;\npublic class App { public static void main(String[] a){} }")],
    )
    with pytest.raises(ValueError, match="does not match package"):
        validate_language_project(LANGUAGE_REGISTRY["java"], entry, v_files, total)

    # Java multiple public classes / filename mismatch
    v_files2, entry2, total2 = validate_project_submission(
        "Main.java",
        [("Main.java", "public class WrongName { public static void main(String[] a){} }")],
    )
    with pytest.raises(ValueError, match="does not match filename"):
        validate_language_project(LANGUAGE_REGISTRY["java"], entry2, v_files2, total2)

    # Go nested packages without root go.mod
    v_files3, entry3, total3 = validate_project_submission(
        "main.go",
        [("main.go", "package main\nfunc main(){}"), ("sub/calc.go", "package sub\nfunc Add() int { return 1 }")],
    )
    with pytest.raises(ValueError, match="require a root 'go.mod'"):
        validate_language_project(LANGUAGE_REGISTRY["go"], entry3, v_files3, total3)

    # go.mod with external require / replace / toolchain rejected
    for bad_mod in (
        "module app\ngo 1.26\nrequire github.com/evil/pkg v1.0.0\n",
        "module app\nreplace foo => /etc/passwd\n",
        "module app\ntoolchain go1.26.12\n",
    ):
        v_files4, entry4, total4 = validate_project_submission(
            "main.go",
            [("main.go", "package main\nfunc main(){}"), ("go.mod", bad_mod)],
        )
        with pytest.raises(ValueError, match="go.mod"):
            validate_language_project(LANGUAGE_REGISTRY["go"], entry4, v_files4, total4)

    # JavaScript package.json scripts/dependencies rejected
    r_js = client.post(
        "/execute",
        json={
            "language": "javascript",
            "entry_point": "main.js",
            "files": [
                {"path": "main.js", "content": "console.log(1)"},
                {"path": "package.json", "content": '{"scripts": {"postinstall": "sh"}}'},
            ],
        },
    )
    assert r_js.status_code == 422


def test_java_entry_parser_ignores_comment_tokens_inside_literals():
    from app.services.project_workspace import _parse_java_entry_class, ValidatedProjectFile

    # String literals containing "/*" and "*/" must not swallow real declarations in between
    src_between = (
        'package com.demo;\n'
        'public class Runner {\n'
        '  String open = "/*";\n'
        '  String fake = "package fake.pkg; public class Fake {}";\n'
        '  String close = "*/";\n'
        '}\n'
    )
    assert _parse_java_entry_class(
        ValidatedProjectFile(path="src/com/demo/Runner.java", content=src_between, utf8_bytes=len(src_between))
    ) == "com.demo.Runner"

    # Declarations sitting between "/*" and "*/" literals must still be validated properly
    src_mismatched_between = (
        'class Prefix { String a = "/*"; }\n'
        'package com.demo;\n'
        'public class WrongName { String b = "*/"; }\n'
    )
    with pytest.raises(ValueError, match="does not match filename"):
        _parse_java_entry_class(
            ValidatedProjectFile(
                path="src/com/demo/Main.java",
                content=src_mismatched_between,
                utf8_bytes=len(src_mismatched_between),
            )
        )

    # Real line/block comments and text blocks are still ignored safely
    src_comments = (
        '// package wrong.pkg;\n'
        '/* public class Bogus {} */\n'
        'package com.demo;\n'
        'public class App {\n'
        '  String esc = "escaped \\"/* quote";\n'
        '  String block = """\npublic class InsideTextBlock {}\n""";\n'
        '}\n'
    )
    assert _parse_java_entry_class(
        ValidatedProjectFile(path="com/demo/App.java", content=src_comments, utf8_bytes=len(src_comments))
    ) == "com.demo.App"


def test_multifile_command_construction_for_all_languages():
    # Python nested package + PYTHONPATH=/workspace
    py_files, py_entry, py_total = validate_project_submission(
        "src/app.py",
        [
            ("src/app.py", "from modules.math_utils import add\nprint(add(2,3))"),
            ("modules/__init__.py", ""),
            ("modules/math_utils.py", "def add(a,b): return a+b"),
        ],
    )
    py_proj = validate_language_project(LANGUAGE_REGISTRY["python"], py_entry, py_files, py_total)
    comp, run, env = build_project_commands(LANGUAGE_REGISTRY["python"], py_proj)
    assert comp is None
    assert run == ("python", "--", "/workspace/src/app.py")
    assert env == (("PYTHONPATH", "/workspace"),)

    # C excludes headers from translation unit manifest
    c_files, c_entry, c_total = validate_project_submission(
        "main.c",
        [("main.c", '#include "math_utils.h"\nint main(){return add(1,2);}'), ("src/math_utils.c", "int add(int a,int b){return a+b;}"), ("math_utils.h", "int add(int,int);")],
    )
    c_proj = validate_language_project(LANGUAGE_REGISTRY["c"], c_entry, c_files, c_total)
    c_comp, c_run, _ = build_project_commands(LANGUAGE_REGISTRY["c"], c_proj)
    assert c_comp == ("gcc", "-I", "/workspace", "-O2", f"/workspace/{BUILD_DIR_NAME}/app" if False else "-o", f"/workspace/{BUILD_DIR_NAME}/app", "/workspace/main.c", "/workspace/src/math_utils.c")
    assert not any(arg.endswith(".h") for arg in c_comp)
    assert c_run == (f"/workspace/{BUILD_DIR_NAME}/app",)

    # Java resolves packaged main class + build dir
    j_files, j_entry, j_total = validate_project_submission(
        "src/com/demo/Runner.java",
        [
            ("src/com/demo/Runner.java", "package com.demo;\npublic class Runner { public static void main(String[] a){} }"),
            ("src/com/demo/Helper.java", "package com.demo;\nclass Helper {}"),
        ],
    )
    j_proj = validate_language_project(LANGUAGE_REGISTRY["java"], j_entry, j_files, j_total)
    j_comp, j_run, _ = build_project_commands(LANGUAGE_REGISTRY["java"], j_proj)
    assert j_comp == ("javac", "-d", f"/workspace/{BUILD_DIR_NAME}", "/workspace/src/com/demo/Runner.java", "/workspace/src/com/demo/Helper.java")
    assert j_run == ("java", "-cp", f"/workspace/{BUILD_DIR_NAME}", "com.demo.Runner")

    # Go module project uses package target
    g_files, g_entry, g_total = validate_project_submission(
        "main.go",
        [("go.mod", "module app\ngo 1.26"), ("main.go", "package main\nfunc main(){}"), ("pkg/h.go", "package pkg\nfunc X(){}")],
    )
    g_proj = validate_language_project(LANGUAGE_REGISTRY["go"], g_entry, g_files, g_total)
    g_comp, g_run, _ = build_project_commands(LANGUAGE_REGISTRY["go"], g_proj)
    assert g_comp == ("go", "build", "-o", f"/workspace/{BUILD_DIR_NAME}/app", "./")
    assert g_run == (f"/workspace/{BUILD_DIR_NAME}/app",)


def test_workspace_materialization_containment_permissions_and_symlink_rejection(tmp_path):
    ws = tmp_path / "ws_ok"
    ws.mkdir()
    v_files, entry, total = validate_project_submission(
        "main.py",
        [
            ("main.py", "print('नमस्ते')"),
            ("nested/sub/mod.py", "X = 42"),
        ],
    )
    proj = validate_language_project(LANGUAGE_REGISTRY["python"], entry, v_files, total)
    materialize_project_workspace(str(ws), proj, create_build_dir=True)

    assert (ws / BUILD_DIR_NAME).is_dir()
    assert (ws / "main.py").read_text(encoding="utf-8") == "print('नमस्ते')"
    assert (ws / "nested" / "sub" / "mod.py").read_text(encoding="utf-8") == "X = 42"
    if os.name != "nt":
        assert (os.stat(ws).st_mode & 0o777) == 0o700
        assert (os.stat(ws / "main.py").st_mode & 0o777) == 0o600

    # Symlink trap inside workspace directory must never be followed
    outside_target = tmp_path / "outside_secret.txt"
    outside_target.write_text("KEEP_UNTOUCHED", encoding="utf-8")

    def _make_symlink(src: str, dst: str) -> None:
        try:
            os.symlink(src, dst)
        except OSError:
            if os.name == "nt":
                pytest.skip("Symlink creation requires elevated privilege on Windows")
            raise

    ws_sym_dir = tmp_path / "ws_sym_dir"
    ws_sym_dir.mkdir()
    _make_symlink(str(outside_target), str(ws_sym_dir / "nested"))
    with pytest.raises(OSError):
        materialize_project_workspace(str(ws_sym_dir), proj)
    assert outside_target.read_text(encoding="utf-8") == "KEEP_UNTOUCHED"

    # Symlink pre-existing at leaf file must be rejected by O_EXCL / O_NOFOLLOW
    ws_sym_leaf = tmp_path / "ws_sym_leaf"
    ws_sym_leaf.mkdir()
    _make_symlink(str(outside_target), str(ws_sym_leaf / "main.py"))
    with pytest.raises(OSError):
        materialize_project_workspace(str(ws_sym_leaf), proj)
    assert outside_target.read_text(encoding="utf-8") == "KEEP_UNTOUCHED"


def test_windows_contained_materialization_fallback(tmp_path):
    from app.services.project_workspace import _materialize_windows_contained

    ws = tmp_path / "win_ws"
    ws.mkdir()
    v_files, entry, total = validate_project_submission(
        "main.py",
        [
            ("main.py", "print('win')"),
            ("nested/sub/mod.py", "Z = 99"),
        ],
    )
    proj = validate_language_project(LANGUAGE_REGISTRY["python"], entry, v_files, total)
    _materialize_windows_contained(str(ws), proj, create_build_dir=True)

    assert (ws / BUILD_DIR_NAME).is_dir()
    assert (ws / "main.py").read_text(encoding="utf-8") == "print('win')"
    assert (ws / "nested" / "sub" / "mod.py").read_text(encoding="utf-8") == "Z = 99"

    outside = tmp_path / "outside.txt"
    outside.write_text("KEEP", encoding="utf-8")
    ws_trap = tmp_path / "win_trap"
    ws_trap.mkdir()
    try:
        os.symlink(str(outside), str(ws_trap / "nested"))
    except OSError:
        if os.name == "nt":
            pytest.skip("Symlink creation requires elevated privilege on Windows")
        raise
    with pytest.raises(OSError):
        _materialize_windows_contained(str(ws_trap), proj)
    assert outside.read_text(encoding="utf-8") == "KEEP"


def test_multifile_cleanup_and_semaphore_release_on_failures(monkeypatch):
    workspaces = []

    def fail_materialize(*_args, **_kwargs):
        raise OSError("/tmp/secret_internal_host_path failure")

    monkeypatch.setattr(executor, "materialize_project_workspace", fail_materialize)
    v_files, entry, total = validate_project_submission("main.py", [("main.py", "print(1)")])
    proj = validate_language_project(LANGUAGE_REGISTRY["python"], entry, v_files, total)
    resp = executor.execute_project("python", proj)
    assert resp["status"] == "internal_error"
    assert "/tmp/secret_internal_host_path" not in resp["stderr"]

    # Restore materialize_project_workspace and verify clean workspace & semaphore after timeout / Docker failure
    monkeypatch.undo()
    killed = []

    class TimeoutPopen:
        def __init__(self, command, **_kwargs):
            mount_arg = command[command.index("--mount") + 1]
            workspaces.append(mount_arg.split("src=")[1].split(",dst=")[0])
            self.command = command
            self.pid = 778001
            self.stdin = io.BytesIO()
            self.stdout = io.BytesIO()
            self.stderr = io.BytesIO()

        def wait(self, timeout=None):
            raise subprocess.TimeoutExpired(self.command, timeout)

        def kill(self):
            pass

    def fake_run(cmd, **_kwargs):
        if cmd[:2] == ["docker", "kill"]:
            killed.append(cmd[2])
        if cmd[:2] == ["docker", "inspect"]:
            return subprocess.CompletedProcess(cmd, 1, "", "No such object")
        return subprocess.CompletedProcess(cmd, 0, "", "")

    monkeypatch.setattr(executor.subprocess, "Popen", TimeoutPopen)
    monkeypatch.setattr(executor.subprocess, "run", fake_run)
    if hasattr(executor.os, "killpg"):
        monkeypatch.setattr(executor.os, "killpg", lambda *_a: None)

    c_files, c_entry, c_total = validate_project_submission(
        "main.c", [("main.c", "int main(){while(1){}}"), ("h.h", "#define X 1")]
    )
    c_proj = validate_language_project(LANGUAGE_REGISTRY["c"], c_entry, c_files, c_total)
    t_resp = executor.execute_project("c", c_proj)
    assert t_resp["status"] == "time_limit_exceeded"
    assert len(killed) == 1
    assert all(not os.path.exists(ws) for ws in workspaces)

    acquired = [
        executor._execution_semaphore.acquire(blocking=False)
        for _ in range(executor.MAX_CONCURRENT_EXECUTIONS)
    ]
    try:
        assert all(acquired)
    finally:
        for ok in acquired:
            if ok:
                executor._execution_semaphore.release()


def test_multifile_and_singlefile_unit_concurrency_isolation(monkeypatch):
    barrier = Barrier(4)
    seen_workspaces = []
    seen_names = []

    class ConcurrentPopen:
        def __init__(self, command, **_kwargs):
            name = command[command.index("--name") + 1]
            mount_arg = command[command.index("--mount") + 1]
            ws = mount_arg.split("src=")[1].split(",dst=")[0]
            seen_names.append(name)
            seen_workspaces.append(ws)
            barrier.wait(timeout=5)
            self.pid = 778002
            self.stdin = io.BytesIO()
            self.stdout = io.BytesIO(f"ok:{os.path.basename(ws)}".encode("utf-8"))
            self.stderr = io.BytesIO(b"")
            self.returncode = 0

        def wait(self, timeout=None):
            return 0

        def kill(self):
            pass

    monkeypatch.setattr(executor.subprocess, "Popen", ConcurrentPopen)

    v1, e1, t1 = validate_project_submission("main.py", [("main.py", "print(1)"), ("u.py", "X=1")])
    p1 = validate_language_project(LANGUAGE_REGISTRY["python"], e1, v1, t1)
    v2, e2, t2 = validate_project_submission("main.js", [("main.js", "console.log(2)"), ("u.js", "exports.x=2")])
    p2 = validate_language_project(LANGUAGE_REGISTRY["javascript"], e2, v2, t2)

    tasks = [
        lambda: executor.execute_python("print('s1')"),
        lambda: executor.execute_project("python", p1),
        lambda: executor.execute_project("javascript", p2),
        lambda: executor.execute_ruby("puts 's2'"),
    ]
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = [f.result() for f in [pool.submit(fn) for fn in tasks]]

    assert all(r["status"] == "accepted" for r in results)
    assert len(set(seen_names)) == 4
    assert len(set(seen_workspaces)) == 4
    assert all(not os.path.exists(ws) for ws in seen_workspaces)
