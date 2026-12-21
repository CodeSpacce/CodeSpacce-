"""Real Docker verification tests for JS, PHP, Ruby, and Go when runtime images exist."""

import glob
import subprocess
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient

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
from app.services.languages import LANGUAGE_REGISTRY, is_docker_image_local

pytestmark = pytest.mark.docker

client = TestClient(app)


def _require_local_image(language_id: str):
    spec = LANGUAGE_REGISTRY[language_id]
    if not is_docker_image_local(spec.docker_image):
        pytest.skip(
            f"Docker image '{spec.docker_image}' not available locally (pending image download approval)"
        )


@pytest.mark.parametrize(
    "language,code,expected_out",
    [
        ("javascript", "console.log('Hello', 2 + 3);", "Hello 5"),
        ("php", "<?php echo 'Hello ' . (2 + 3);", "Hello 5"),
        ("ruby", "puts \"Hello #{2 + 3}\"", "Hello 5"),
        ("go", 'package main\nimport "fmt"\nfunc main(){ fmt.Println("Hello", 2+3) }', "Hello 5"),
    ],
)
def test_new_language_hello_and_arithmetic_docker(language, code, expected_out):
    _require_local_image(language)
    resp = client.post("/execute", json={"language": language, "source_code": code, "stdin": ""})
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "accepted"
    assert body["stdout"].strip() == expected_out


@pytest.mark.parametrize(
    "language,code",
    [
        (
            "javascript",
            "const fs = require('fs');\n"
            "const lines = fs.readFileSync(0, 'utf8').trim().split('\\n');\n"
            "console.log('नमस्ते ' + lines[0]);\nconsole.log(lines[1]);",
        ),
        (
            "php",
            "<?php\n"
            "$a = trim(fgets(STDIN));\n"
            "$b = trim(fgets(STDIN));\n"
            "echo \"नमस्ते $a\\n$b\\n\";",
        ),
        (
            "ruby",
            "a = STDIN.gets.to_s.strip\nb = STDIN.gets.to_s.strip\nputs \"नमस्ते #{a}\"\nputs b\n",
        ),
        (
            "go",
            'package main\nimport ("bufio"; "fmt"; "os")\n'
            'func main(){\n s := bufio.NewScanner(os.Stdin)\n s.Scan(); a := s.Text()\n s.Scan(); b := s.Text()\n fmt.Printf("नमस्ते %s\\n%s\\n", a, b)\n}',
        ),
    ],
)
def test_new_language_stdin_multiline_unicode_docker(language, code):
    _require_local_image(language)
    resp = client.post(
        "/execute",
        json={"language": language, "source_code": code, "stdin": "Neel\nAgrawal\n"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "accepted"
    assert body["stdout"] == "नमस्ते Neel\nAgrawal\n"


@pytest.mark.parametrize(
    "language,code,expected_status",
    [
        ("javascript", "console.log(", "runtime_error"),
        ("php", "<?php echo ;", "runtime_error"),
        ("ruby", "puts (", "runtime_error"),
        ("go", "package main\nfunc main( {\n", "compilation_error"),
    ],
)
def test_new_language_syntax_and_compile_errors_docker(language, code, expected_status):
    _require_local_image(language)
    resp = client.post("/execute", json={"language": language, "source_code": code, "stdin": ""})
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == expected_status
    if expected_status == "compilation_error":
        assert body["compile_output"] != ""
    else:
        assert (body["stderr"] or body["stdout"]) != ""


@pytest.mark.parametrize(
    "language,code",
    [
        ("javascript", "while (true) {}"),
        ("php", "<?php while (true) {}"),
        ("ruby", "loop {}"),
        ("go", "package main\nfunc main(){ for {} }"),
    ],
)
def test_new_language_timeout_and_recovery_docker(language, code):
    _require_local_image(language)
    timed = client.post("/execute", json={"language": language, "source_code": code, "stdin": ""})
    assert timed.status_code == 200
    assert timed.json()["status"] == "time_limit_exceeded"

    ok = client.post("/execute", json={"language": "python", "source_code": "print('recovered')", "stdin": ""})
    assert ok.status_code == 200
    assert ok.json()["stdout"].strip() == "recovered"


@pytest.mark.parametrize(
    "language,code",
    [
        ("javascript", "console.log('X'.repeat(1500000));"),
        ("php", "<?php echo str_repeat('X', 1500000);"),
        ("ruby", "print 'X' * 1_500_000"),
        ("go", 'package main\nimport ("fmt"; "strings")\nfunc main(){ fmt.Print(strings.Repeat("X", 1500000)) }'),
    ],
)
def test_new_language_bounded_output_docker(language, code):
    _require_local_image(language)
    resp = client.post("/execute", json={"language": language, "source_code": code, "stdin": ""})
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "accepted"
    assert body["stdout"].endswith("...[output truncated]")


@pytest.mark.parametrize(
    "language,code",
    [
        (
            "javascript",
            "const fs = require('fs'); const net = require('net');\n"
            "console.log('uid', process.getuid());\n"
            "try { fs.writeFileSync('/etc/ro_js', 'x'); } catch (e) { console.log('ro', e.code); }\n"
            "const s = net.connect(80, '1.1.1.1');\n"
            "s.on('error', e => { console.log('net', e.code); });\n",
        ),
        (
            "php",
            "<?php\n"
            "echo 'uid ' . posix_getuid() . \"\\n\";\n"
            "$r = @file_put_contents('/etc/ro_php', 'x');\n"
            "echo 'ro ' . ($r === false ? 'blocked' : 'ok') . \"\\n\";\n"
            "$s = @fsockopen('1.1.1.1', 80, $eno, $estr, 1);\n"
            "echo 'net ' . ($s === false ? 'blocked' : 'ok') . \"\\n\";\n",
        ),
        (
            "ruby",
            "require 'socket'\n"
            "puts \"uid #{Process.uid}\"\n"
            "begin; File.write('/etc/ro_rb', 'x'); rescue => e; puts \"ro #{e.class}\"; end\n"
            "begin; TCPSocket.new('1.1.1.1', 80); rescue => e; puts \"net #{e.class}\"; end\n",
        ),
        (
            "go",
            'package main\nimport ("fmt"; "net"; "os"; "time")\n'
            'func main(){\n'
            ' fmt.Println("uid", os.Getuid())\n'
            ' err := os.WriteFile("/etc/ro_go", []byte("x"), 0644)\n'
            ' fmt.Println("ro", err != nil)\n'
            ' _, nerr := net.DialTimeout("tcp", "1.1.1.1:80", time.Second)\n'
            ' fmt.Println("net", nerr != nil)\n'
            '}',
        ),
    ],
)
def test_new_language_sandbox_isolation_docker(language, code):
    _require_local_image(language)
    resp = client.post("/execute", json={"language": language, "source_code": code, "stdin": ""})
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "accepted"
    assert "uid 0" not in body["stdout"]
    assert "ro" in body["stdout"]
    assert "net" in body["stdout"]


def test_cross_language_docker_concurrency_and_cleanup():
    tasks = [
        (execute_python, "print('mix-py:' + input())", "1\n"),
        (execute_c, '#include <stdio.h>\nint main(){ int x; scanf("%d",&x); printf("mix-c:%d", x); }', "2\n"),
        (execute_cpp, '#include <iostream>\nint main(){ int x; std::cin >> x; std::cout << "mix-cpp:" << x; }', "3\n"),
        (execute_java, 'import java.util.Scanner;\npublic class Main{ public static void main(String[] a){ Scanner s=new Scanner(System.in); System.out.print("mix-java:"+s.nextInt()); }}', "4\n"),
        (execute_python, "print('mix-py2:' + input())", "5\n"),
    ]
    with ThreadPoolExecutor(max_workers=5) as pool:
        results = list(pool.map(lambda item: item[0](item[1], item[2]), tasks))

    assert [r["stdout"].strip() for r in results] == [
        "mix-py:1",
        "mix-c:2",
        "mix-cpp:3",
        "mix-java:4",
        "mix-py2:5",
    ]
    ps = subprocess.run(
        ["docker", "ps", "-a", "--filter", "name=compiler-", "--format", "{{.Names}}"],
        capture_output=True,
        text=True,
        check=True,
    )
    assert ps.stdout.strip() == ""
    assert glob.glob("/tmp/compiler_*") == []


def test_go_external_module_blocked_docker():
    _require_local_image("go")
    resp = client.post(
        "/execute",
        json={
            "language": "go",
            "source_code": 'package main\nimport _ "github.com/example/nonexistent"\nfunc main() {}\n',
            "stdin": "",
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "compilation_error"
    assert body["compile_output"] != ""


def test_languages_endpoint_live_docker():
    resp = client.get("/languages")
    assert resp.status_code == 200
    expected = [
        lang_id
        for lang_id, spec in LANGUAGE_REGISTRY.items()
        if spec.runtime_verified and is_docker_image_local(spec.docker_image)
    ]
    assert resp.json() == {"languages": expected}
    if all(is_docker_image_local(LANGUAGE_REGISTRY[k].docker_image) for k in LANGUAGE_REGISTRY):
        assert resp.json()["languages"] == [
            "python", "c", "cpp", "java", "javascript", "php", "ruby", "go"
        ]


def test_eight_language_docker_concurrency_and_recovery():
    for lang in ("javascript", "php", "ruby", "go"):
        _require_local_image(lang)

    tasks = [
        (execute_python, "print('8-py:' + input())", "1\n"),
        (execute_c, '#include <stdio.h>\nint main(){ int x; scanf("%d",&x); printf("8-c:%d", x); }', "2\n"),
        (execute_cpp, '#include <iostream>\nint main(){ int x; std::cin >> x; std::cout << "8-cpp:" << x; }', "3\n"),
        (execute_java, 'import java.util.Scanner;\npublic class Main{ public static void main(String[] a){ Scanner s=new Scanner(System.in); System.out.print("8-java:"+s.nextInt()); }}', "4\n"),
        (execute_javascript, "const fs=require('fs'); console.log('8-js:'+fs.readFileSync(0,'utf8').trim());", "5\n"),
        (execute_php, "<?php echo '8-php:' . trim(fgets(STDIN));", "6\n"),
        (execute_ruby, "puts '8-rb:' + STDIN.gets.to_s.strip", "7\n"),
        (execute_go, 'package main\nimport ("bufio"; "fmt"; "os")\nfunc main(){ s:=bufio.NewScanner(os.Stdin); s.Scan(); fmt.Print("8-go:"+s.Text()) }', "8\n"),
    ]
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(lambda item: item[0](item[1], item[2]), tasks))

    assert [r["stdout"].strip() for r in results] == [
        "8-py:1",
        "8-c:2",
        "8-cpp:3",
        "8-java:4",
        "8-js:5",
        "8-php:6",
        "8-rb:7",
        "8-go:8",
    ]

    # Recovery after runtime/compile errors across newly added languages
    err_res = execute_go("package main\nfunc main( {")
    assert err_res["status"] == "compilation_error"
    ok_res = execute_javascript("console.log('post-failure-ok')")
    assert ok_res["status"] == "accepted"
    assert ok_res["stdout"].strip() == "post-failure-ok"

    ps = subprocess.run(
        ["docker", "ps", "-a", "--filter", "name=compiler-", "--format", "{{.Names}}"],
        capture_output=True,
        text=True,
        check=True,
    )
    assert ps.stdout.strip() == ""
    assert glob.glob("/tmp/compiler_*") == []
