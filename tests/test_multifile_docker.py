"""Real Docker multi-file execution, isolation, and concurrency tests for all 8 languages."""

import glob
import subprocess
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient

from app.main import app

pytestmark = pytest.mark.docker

client = TestClient(app)


def _exec_project(language: str, entry_point: str, files: list[dict[str, str]], stdin: str = ""):
    resp = client.post(
        "/execute",
        json={
            "language": language,
            "entry_point": entry_point,
            "files": files,
            "stdin": stdin,
        },
    )
    assert resp.status_code == 200
    return resp.json()


@pytest.mark.parametrize(
    "language,entry_point,files,stdin,expected_substr",
    [
        (
            "python",
            "main.py",
            [
                {"path": "main.py", "content": "from modules.math_utils import add\nname = input()\nprint('नमस्ते', name, add(5, 3))"},
                {"path": "modules/__init__.py", "content": ""},
                {"path": "modules/math_utils.py", "content": "def add(a, b):\n    return a + b\n"},
            ],
            "Neel\n",
            "नमस्ते Neel 8",
        ),
        (
            "c",
            "main.c",
            [
                {"path": "main.c", "content": '#include <stdio.h>\n#include "inc/math_utils.h"\nint main(){ char s[32]; scanf("%31s", s); printf("नमस्ते %s %d\\n", s, add(5, 3)); return 0; }'},
                {"path": "inc/math_utils.h", "content": "int add(int a, int b);"},
                {"path": "src/math_utils.c", "content": "int add(int a, int b) { return a + b; }"},
            ],
            "Neel\n",
            "नमस्ते Neel 8",
        ),
        (
            "cpp",
            "main.cpp",
            [
                {"path": "main.cpp", "content": '#include <iostream>\n#include <string>\n#include "inc/calc.hpp"\nint main(){ std::string s; std::cin >> s; std::cout << "नमस्ते " << s << " " << add(5, 3) << "\\n"; }'},
                {"path": "inc/calc.hpp", "content": "int add(int a, int b);"},
                {"path": "src/calc.cc", "content": "int add(int a, int b) { return a + b; }"},
            ],
            "Neel\n",
            "नमस्ते Neel 8",
        ),
        (
            "java",
            "src/com/example/Main.java",
            [
                {
                    "path": "src/com/example/Main.java",
                    "content": (
                        "package com.example;\n"
                        "import java.util.Scanner;\n"
                        "import com.example.utils.Calculator;\n"
                        "public class Main {\n"
                        "  public static void main(String[] args) {\n"
                        "    Scanner sc = new Scanner(System.in);\n"
                        "    String name = sc.nextLine();\n"
                        '    System.out.println("नमस्ते " + name + " " + Calculator.add(5, 3));\n'
                        "  }\n"
                        "}\n"
                    ),
                },
                {
                    "path": "src/com/example/utils/Calculator.java",
                    "content": "package com.example.utils;\npublic class Calculator { public static int add(int a, int b) { return a + b; } }\n",
                },
            ],
            "Neel\n",
            "नमस्ते Neel 8",
        ),
        (
            "javascript",
            "main.js",
            [
                {"path": "main.js", "content": "const fs = require('fs');\nconst { add } = require('./lib/math');\nconst name = fs.readFileSync(0, 'utf8').trim();\nconsole.log(`नमस्ते ${name} ${add(5, 3)}`);\n"},
                {"path": "lib/math.js", "content": "exports.add = (a, b) => a + b;\n"},
            ],
            "Neel\n",
            "नमस्ते Neel 8",
        ),
        (
            "javascript",
            "main.mjs",
            [
                {"path": "main.mjs", "content": "import fs from 'node:fs';\nimport { add } from './lib/math.mjs';\nconst name = fs.readFileSync(0, 'utf8').trim();\nconsole.log(`नमस्ते ${name} ${add(5, 3)}`);\n"},
                {"path": "lib/math.mjs", "content": "export function add(a, b) { return a + b; }\n"},
            ],
            "Neel\n",
            "नमस्ते Neel 8",
        ),
        (
            "php",
            "main.php",
            [
                {"path": "main.php", "content": "<?php\nrequire_once __DIR__ . '/includes/calc.php';\n$name = trim(fgets(STDIN));\necho \"नमस्ते $name \" . add(5, 3) . \"\\n\";\n"},
                {"path": "includes/calc.php", "content": "<?php\nfunction add($a, $b) { return $a + $b; }\n"},
            ],
            "Neel\n",
            "नमस्ते Neel 8",
        ),
        (
            "ruby",
            "main.rb",
            [
                {"path": "main.rb", "content": "require_relative 'lib/calc'\nname = STDIN.gets.to_s.strip\nputs \"नमस्ते #{name} #{Calc.add(5, 3)}\"\n"},
                {"path": "lib/calc.rb", "content": "module Calc\n  def self.add(a, b); a + b; end\nend\n"},
            ],
            "Neel\n",
            "नमस्ते Neel 8",
        ),
        (
            "go",
            "main.go",
            [
                {"path": "main.go", "content": 'package main\nimport ("bufio"; "fmt"; "os")\nfunc main(){ s := bufio.NewScanner(os.Stdin); s.Scan(); fmt.Printf("नमस्ते %s %d\\n", s.Text(), add(5, 3)) }\n'},
                {"path": "calculator.go", "content": "package main\nfunc add(a, b int) int { return a + b }\n"},
            ],
            "Neel\n",
            "नमस्ते Neel 8",
        ),
        (
            "go",
            "cmd/app/main.go",
            [
                {"path": "go.mod", "content": "module example.com/demo\ngo 1.26\n"},
                {"path": "cmd/app/main.go", "content": 'package main\nimport ("bufio"; "fmt"; "os"; "example.com/demo/calc")\nfunc main(){ s := bufio.NewScanner(os.Stdin); s.Scan(); fmt.Printf("नमस्ते %s %d\\n", s.Text(), calc.Add(5, 3)) }\n'},
                {"path": "calc/add.go", "content": "package calc\nfunc Add(a, b int) int { return a + b }\n"},
            ],
            "Neel\n",
            "नमस्ते Neel 8",
        ),
    ],
)
def test_multifile_eight_languages_success_nested_stdin_unicode(
    language, entry_point, files, stdin, expected_substr
):
    body = _exec_project(language, entry_point, files, stdin=stdin)
    assert body["status"] == "accepted"
    assert expected_substr in body["stdout"]
    assert body["stderr"] == ""


@pytest.mark.parametrize(
    "language,entry_point,files,expected_status",
    [
        (
            "c",
            "main.c",
            [
                {"path": "main.c", "content": "int missing_fn(int); int main(){ return missing_fn(1); }"},
                {"path": "other.c", "content": "int other_fn(int x){ return x; }"},
            ],
            "compilation_error",
        ),
        (
            "cpp",
            "main.cpp",
            [
                {"path": "main.cpp", "content": "int missing_fn(int); int main(){ return missing_fn(1); }"},
                {"path": "other.cpp", "content": "int other_fn(int x){ return x; }"},
            ],
            "compilation_error",
        ),
        (
            "java",
            "Main.java",
            [
                {"path": "Main.java", "content": "public class Main { public static void main(String[] a){ System.out.println(Helper.missing()); } }"},
                {"path": "Helper.java", "content": "class Helper { static int ok(){ return 1; } }"},
            ],
            "compilation_error",
        ),
        (
            "go",
            "main.go",
            [
                {"path": "main.go", "content": 'package main\nfunc main(){ println(missingSym()) }'},
                {"path": "helper.go", "content": "package main\nfunc present() int { return 1 }"},
            ],
            "compilation_error",
        ),
        (
            "python",
            "main.py",
            [
                {"path": "main.py", "content": "import broken"},
                {"path": "broken.py", "content": "def f(:\n  pass"},
            ],
            "runtime_error",
        ),
        (
            "javascript",
            "main.js",
            [
                {"path": "main.js", "content": "require('./broken');"},
                {"path": "broken.js", "content": "const x = ("},
            ],
            "runtime_error",
        ),
        (
            "php",
            "main.php",
            [
                {"path": "main.php", "content": "<?php require 'broken.php';"},
                {"path": "broken.php", "content": "<?php function f( {}"},
            ],
            "runtime_error",
        ),
        (
            "ruby",
            "main.rb",
            [
                {"path": "main.rb", "content": "require_relative 'broken'"},
                {"path": "broken.rb", "content": "def f("},
            ],
            "runtime_error",
        ),
    ],
)
def test_multifile_syntax_compile_and_linker_errors(
    language, entry_point, files, expected_status
):
    body = _exec_project(language, entry_point, files)
    assert body["status"] == expected_status
    if expected_status == "compilation_error":
        assert body["compile_output"] != ""
    else:
        assert (body["stderr"] or body["stdout"]) != ""


@pytest.mark.parametrize(
    "language,entry_point,files",
    [
        ("python", "main.py", [{"path": "main.py", "content": "import helper\nhelper.boom()"}, {"path": "helper.py", "content": "def boom(): raise RuntimeError('py-rt')"}]),
        ("c", "main.c", [{"path": "main.c", "content": "#include <stdio.h>\nvoid boom(void); int main(){ boom(); return 0; }"}, {"path": "b.c", "content": "#include <stdio.h>\n#include <stdlib.h>\nvoid boom(void){ fprintf(stderr, \"c-rt\\n\"); exit(2); }"}]),
        ("cpp", "main.cpp", [{"path": "main.cpp", "content": "#include <stdexcept>\nvoid boom(); int main(){ boom(); }"}, {"path": "b.cpp", "content": "#include <stdexcept>\nvoid boom(){ throw std::runtime_error(\"cpp-rt\"); }"}]),
        ("java", "Main.java", [{"path": "Main.java", "content": "public class Main { public static void main(String[] a){ Helper.boom(); } }"}, {"path": "Helper.java", "content": "class Helper { static void boom(){ throw new RuntimeException(\"java-rt\"); } }"}]),
        ("javascript", "main.js", [{"path": "main.js", "content": "require('./b').boom();"}, {"path": "b.js", "content": "exports.boom = () => { throw new Error('js-rt'); };"}]),
        ("php", "main.php", [{"path": "main.php", "content": "<?php require 'b.php'; boom();"}, {"path": "b.php", "content": "<?php function boom(){ throw new RuntimeException('php-rt'); }"}]),
        ("ruby", "main.rb", [{"path": "main.rb", "content": "require_relative 'b'; B.boom"}, {"path": "b.rb", "content": "module B; def self.boom; raise 'rb-rt'; end; end"}]),
        ("go", "main.go", [{"path": "main.go", "content": "package main\nfunc main(){ boom() }"}, {"path": "b.go", "content": 'package main\nfunc boom(){ panic("go-rt") }'}]),
    ],
)
def test_multifile_runtime_errors_across_eight_languages(language, entry_point, files):
    body = _exec_project(language, entry_point, files)
    assert body["status"] == "runtime_error"
    assert (body["stderr"] or body["stdout"]) != ""


def test_multifile_timeout_bounded_output_sandbox_and_offline_deps():
    # Timeout + clean recovery
    to_res = _exec_project(
        "python",
        "main.py",
        [{"path": "main.py", "content": "import spin; spin.forever()"}, {"path": "spin.py", "content": "def forever():\n while True: pass"}],
    )
    assert to_res["status"] == "time_limit_exceeded"
    ok_res = _exec_project(
        "python",
        "main.py",
        [{"path": "main.py", "content": "import ok; print(ok.val)"}, {"path": "ok.py", "content": "val = 'recovered'"}],
    )
    assert ok_res["stdout"].strip() == "recovered"

    # Bounded output truncation
    big_res = _exec_project(
        "javascript",
        "main.js",
        [{"path": "main.js", "content": "console.log(require('./gen').make());"}, {"path": "gen.js", "content": "exports.make = () => 'Z'.repeat(1500000);"}],
    )
    assert big_res["status"] == "accepted"
    assert big_res["stdout"].endswith("...[output truncated]")

    # Sandbox checks in multi-file Python project
    sb_res = _exec_project(
        "python",
        "main.py",
        [
            {"path": "main.py", "content": "import probe\nprobe.check()"},
            {
                "path": "probe.py",
                "content": (
                    "import os, socket\n"
                    "def check():\n"
                    "  print('uid', os.getuid())\n"
                    "  try:\n    open('/etc/ro_mf','w')\n  except OSError:\n    print('ro_blocked')\n"
                    "  try:\n    s=socket.socket(); s.settimeout(1); s.connect(('1.1.1.1',80))\n  except OSError:\n    print('net_blocked')\n"
                ),
            },
        ],
    )
    assert sb_res["status"] == "accepted"
    assert "uid 0" not in sb_res["stdout"]
    assert "ro_blocked" in sb_res["stdout"]
    assert "net_blocked" in sb_res["stdout"]

    # Go nested local module blocks external imports offline
    go_ext = _exec_project(
        "go",
        "main.go",
        [
            {"path": "go.mod", "content": "module localdemo\ngo 1.26\n"},
            {"path": "main.go", "content": 'package main\nimport _ "github.com/example/nonexistent"\nfunc main(){}\n'},
        ],
    )
    assert go_ext["status"] == "compilation_error"

    ps = subprocess.run(
        ["docker", "ps", "-a", "--filter", "name=compiler-", "--format", "{{.Names}}"],
        capture_output=True,
        text=True,
        check=True,
    )
    assert ps.stdout.strip() == ""
    assert glob.glob("/tmp/compiler_*") == []


def test_mixed_single_and_multifile_eight_language_docker_concurrency():
    payloads = [
        {"language": "python", "source_code": "print('sf-py')", "stdin": ""},
        {
            "language": "python",
            "entry_point": "main.py",
            "files": [{"path": "main.py", "content": "import u; print('mf-py:' + u.V)"}, {"path": "u.py", "content": "V = 'A'"}],
            "stdin": "",
        },
        {
            "language": "python",
            "entry_point": "main.py",
            "files": [{"path": "main.py", "content": "import u; print('mf-py:' + u.V)"}, {"path": "u.py", "content": "V = 'B'"}],
            "stdin": "",
        },
        {
            "language": "c",
            "entry_point": "main.c",
            "files": [{"path": "main.c", "content": "#include <stdio.h>\nint val(void); int main(){ printf(\"mf-c:%d\\n\", val()); }"}, {"path": "v.c", "content": "int val(void){ return 9; }"}],
            "stdin": "",
        },
        {
            "language": "javascript",
            "entry_point": "main.js",
            "files": [{"path": "main.js", "content": "console.log('mf-js:' + require('./u').v);"}, {"path": "u.js", "content": "exports.v = 'ok';"}],
            "stdin": "",
        },
        {
            "language": "php",
            "entry_point": "main.php",
            "files": [{"path": "main.php", "content": "<?php require 'u.php'; echo 'mf-php:' . $v;"}, {"path": "u.php", "content": "<?php $v = 'ok';"}],
            "stdin": "",
        },
        {
            "language": "ruby",
            "entry_point": "main.rb",
            "files": [{"path": "main.rb", "content": "require_relative 'u'; puts 'mf-rb:' + V"}, {"path": "u.rb", "content": "V = 'ok'"}],
            "stdin": "",
        },
        {"language": "python", "entry_point": "main.py", "files": [{"path": "main.py", "content": "raise ValueError('isolated-fail')"}], "stdin": ""},
    ]

    def call_api(body):
        return client.post("/execute", json=body).json()

    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(call_api, payloads))

    assert results[0]["stdout"].strip() == "sf-py"
    assert results[1]["stdout"].strip() == "mf-py:A"
    assert results[2]["stdout"].strip() == "mf-py:B"
    assert results[3]["stdout"].strip() == "mf-c:9"
    assert results[4]["stdout"].strip() == "mf-js:ok"
    assert results[5]["stdout"].strip() == "mf-php:ok"
    assert results[6]["stdout"].strip() == "mf-rb:ok"
    assert results[7]["status"] == "runtime_error"

    recovery = client.post(
        "/execute",
        json={"language": "cpp", "entry_point": "main.cpp", "files": [{"path": "main.cpp", "content": "#include <iostream>\nint k(); int main(){ std::cout << k(); }"}, {"path": "k.cpp", "content": "int k(){ return 7; }"}]},
    )
    assert recovery.status_code == 200
    assert recovery.json()["stdout"].strip() == "7"

    ps = subprocess.run(
        ["docker", "ps", "-a", "--filter", "name=compiler-", "--format", "{{.Names}}"],
        capture_output=True,
        text=True,
        check=True,
    )
    assert ps.stdout.strip() == ""
    assert glob.glob("/tmp/compiler_*") == []


def test_c_multifile_abort_signal_docker():
    res = _exec_project(
        "c",
        "main.c",
        [
            {"path": "main.c", "content": "#include <stdlib.h>\nvoid fail_abort(void); int main(){ fail_abort(); return 0; }"},
            {"path": "helper.c", "content": "#include <stdlib.h>\nvoid fail_abort(void){ abort(); }"},
        ],
    )
    assert res["status"] == "runtime_error"
    assert res["status"] != "docker_unavailable"
    assert isinstance(res["stderr"], str)

    ps = subprocess.run(
        ["docker", "ps", "-a", "--filter", "name=compiler-", "--format", "{{.Names}}"],
        capture_output=True,
        text=True,
        check=True,
    )
    assert ps.stdout.strip() == ""
    assert glob.glob("/tmp/compiler_*") == []


@pytest.mark.parametrize(
    "mode_oct,should_fail,should_timeout,expected_status",
    [
        ("0o500", False, False, "accepted"),
        ("0o000", True, False, "runtime_error"),
        ("0o400", False, True, "time_limit_exceeded"),
    ],
)
def test_restrictive_workspace_permissions_real_docker_cleanup(
    mode_oct, should_fail, should_timeout, expected_status, monkeypatch
):
    # Explicitly allow container workspace writes in this fixture to verify host-side cleanup of 0o000/0o400/0o500 dirs.
    monkeypatch.setenv("COMPILER_READONLY_WORKSPACE", "false")
    if should_timeout:
        code = (
            "import os\n"
            "os.makedirs('/workspace/locked/nested', 0o700)\n"
            "open('/workspace/locked/nested/f.txt', 'w').write('data')\n"
            f"os.chmod('/workspace/locked/nested', {mode_oct})\n"
            f"os.chmod('/workspace/locked', {mode_oct})\n"
            "while True:\n    pass\n"
        )
    elif should_fail:
        code = (
            "import os, sys\n"
            "os.makedirs('/workspace/locked/nested', 0o700)\n"
            "open('/workspace/locked/nested/f.txt', 'w').write('data')\n"
            f"os.chmod('/workspace/locked/nested', {mode_oct})\n"
            f"os.chmod('/workspace/locked', {mode_oct})\n"
            "sys.exit(2)\n"
        )
    else:
        code = (
            "import os\n"
            "os.makedirs('/workspace/locked/nested', 0o700)\n"
            "open('/workspace/locked/nested/f.txt', 'w').write('data')\n"
            f"os.chmod('/workspace/locked/nested', {mode_oct})\n"
            f"os.chmod('/workspace/locked', {mode_oct})\n"
            "print('done')\n"
        )

    res = _exec_project(
        "python",
        "main.py",
        [{"path": "main.py", "content": code}],
    )
    assert res["status"] == expected_status

    recovery = _exec_project(
        "python",
        "main.py",
        [{"path": "main.py", "content": "print('clean-after')"}],
    )
    assert recovery["status"] == "accepted"
    assert recovery["stdout"].strip() == "clean-after"

    ps = subprocess.run(
        ["docker", "ps", "-a", "--filter", "name=compiler-", "--format", "{{.Names}}"],
        capture_output=True,
        text=True,
        check=True,
    )
    assert ps.stdout.strip() == ""
    assert glob.glob("/tmp/compiler_*") == []
