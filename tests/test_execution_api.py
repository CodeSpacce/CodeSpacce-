import pytest
from fastapi.testclient import TestClient
from app.main import app

pytestmark = pytest.mark.docker

client = TestClient(app)


@pytest.mark.parametrize(
    "language,source_code,expected_output",
    [
        (
            "javascript",
            'console.log("Hello", require("fs").readFileSync(0, "utf8").trim());',
            "Hello Neel",
        ),
        (
            "php",
            '<?php echo "Hello " . trim(fgets(STDIN));',
            "Hello Neel",
        ),
        (
            "ruby",
            'puts "Hello " + STDIN.gets.chomp',
            "Hello Neel",
        ),
        (
            "go",
            'package main\nimport "fmt"\nfunc main(){var name string; fmt.Scan(&name); fmt.Println("Hello", name)}',
            "Hello Neel",
        ),
        (
            "python",
            "name = input()\nprint('Hello', name)",
            "Hello Neel",
        ),
        (
            "c",
            '#include <stdio.h>\nint main() { char name[50]; scanf("%49s", name); printf("Hello %s", name); return 0; }',
            "Hello Neel",
        ),
        (
            "cpp",
            '#include <iostream>\n#include <string>\nusing namespace std;\nint main() { string name; cin >> name; cout << "Hello " << name; return 0; }',
            "Hello Neel",
        ),
        (
            "java",
            'import java.util.Scanner;\npublic class Main { public static void main(String[] args) { Scanner sc = new Scanner(System.in); String name = sc.nextLine(); System.out.println("Hello " + name); } }',
            "Hello Neel",
        ),
    ],
)
def test_real_language_execution(language, source_code, expected_output):
    response = client.post(
        "/execute",
        json={
            "language": language,
            "source_code": source_code,
            "stdin": "Neel\n",
        },
    )

    assert response.status_code == 200
    result = response.json()

    assert result["status"] == "accepted"
    assert result["stdout"].strip() == expected_output
    assert result["stderr"] == ""
@pytest.mark.parametrize(
    "language,source_code",
    [
        ("c", "int main( { return 0; }"),
        ("cpp", "int main( { return 0; }"),
        ("java", "public class Main { invalid syntax }"),
    ],
)
def test_compilation_error(language, source_code):
    response = client.post(
        "/execute",
        json={
            "language": language,
            "source_code": source_code,
            "stdin": "",
        },
    )

    assert response.status_code == 200

    result = response.json()

    assert result["status"] == "compilation_error"
    assert result["compile_output"] != ""
@pytest.mark.parametrize(
    "language,source_code",
    [
        ("python", "raise ValueError('Test runtime error')"),
        ("c", "#include <stdlib.h>\nint main() { abort(); }"),
        ("cpp", "#include <cstdlib>\nint main() { abort(); }"),
        ("java", "public class Main { public static void main(String[] args) { throw new RuntimeException(\"Test runtime error\"); } }"),
    ],
)
def test_runtime_error(language, source_code):
    response = client.post(
        "/execute",
        json={
            "language": language,
            "source_code": source_code,
            "stdin": "",
        },
    )

    assert response.status_code == 200

    result = response.json()

    assert result["status"] == "runtime_error"
    assert result["stderr"] != ""
@pytest.mark.parametrize(
    "language,source_code",
    [
        ("python", "while True:\n    pass"),
        ("c", "int main() { while(1) {} return 0; }"),
        ("cpp", "int main() { while(1) {} return 0; }"),
        ("java", "public class Main { public static void main(String[] args) { while(true) {} } }"),
    ],
)
def test_execution_timeout(language, source_code):
    response = client.post(
        "/execute",
        json={
            "language": language,
            "source_code": source_code,
            "stdin": "",
        },
    )

    assert response.status_code == 200

    result = response.json()

    assert result["status"] == "time_limit_exceeded"
    assert result["stderr"] == "Execution time limit exceeded"     
@pytest.mark.parametrize(
    "language,source_code",
    [
        ("c", "int main() { return 10; }"),
        ("cpp", "int main() { return 10; }"),
        ("java", "public class Main { public static void main(String[] args) { System.exit(10); } }"),
    ],
)
def test_program_exit_code_10(language, source_code):
    response = client.post(
        "/execute",
        json={
            "language": language,
            "source_code": source_code,
            "stdin": "",
        },
    )

    assert response.status_code == 200
    result = response.json()
    assert result["status"] == "runtime_error"
    assert result["compile_output"] == ""
@pytest.mark.parametrize(
    "language,source_code",
    [
        ("python", "first = input()\nsecond = input()\nprint('नमस्ते', first)\nprint(second)"),
        ("c", '#include <stdio.h>\nint main() { char a[100], b[100]; fgets(a, 100, stdin); fgets(b, 100, stdin); printf("नमस्ते %s%s", a, b); return 0; }'),
        ("cpp", '#include <iostream>\n#include <string>\nusing namespace std;\nint main() { string a, b; getline(cin, a); getline(cin, b); cout << "नमस्ते " << a << "\\n" << b << "\\n"; }'),
        ("java", 'import java.util.Scanner;\npublic class Main { public static void main(String[] args) { Scanner sc = new Scanner(System.in); String a = sc.nextLine(); String b = sc.nextLine(); System.out.println("नमस्ते " + a); System.out.println(b); } }'),
    ],
)
def test_multiline_unicode_io(language, source_code):
    response = client.post(
        "/execute",
        json={
            "language": language,
            "source_code": source_code,
            "stdin": "Neel\nAgrawal\n",
        },
    )

    assert response.status_code == 200
    result = response.json()
    assert result["status"] == "accepted"
    assert result["stdout"] == "नमस्ते Neel\nAgrawal\n"
    assert result["stderr"] == ""
@pytest.mark.parametrize(
    "language,source_code",
    [
        ("python", "pass"),
        ("c", "int main() { return 0; }"),
        ("cpp", "int main() { return 0; }"),
        ("java", "public class Main { public static void main(String[] args) {} }"),
    ],
)
def test_empty_stdout(language, source_code):
    response = client.post(
        "/execute",
        json={
            "language": language,
            "source_code": source_code,
            "stdin": "",
        },
    )

    assert response.status_code == 200
    result = response.json()
    assert result["status"] == "accepted"
    assert result["stdout"] == ""
    assert result["stderr"] == ""


def test_non_utf8_stdout_does_not_cause_internal_error():
    response = client.post(
        "/execute",
        json={
            "language": "python",
            "source_code": "import sys\nsys.stdout.buffer.write(b'\\xff\\xfehello\\n')",
            "stdin": "",
        },
    )

    assert response.status_code == 200
    result = response.json()
    assert result["status"] == "accepted"
    assert "hello" in result["stdout"]
    assert result["stderr"] == ""


def test_real_docker_bounded_stdout_capture():
    response = client.post(
        "/execute",
        json={
            "language": "python",
            "source_code": "import sys\nsys.stdout.buffer.write(b'A' * 1_500_000)",
            "stdin": "",
        },
    )
    assert response.status_code == 200
    result = response.json()
    assert result["status"] == "accepted"
    assert result["stdout"].endswith("...[output truncated]")
    assert len(result["stdout"]) == 262_144 + len("\n...[output truncated]")
    assert result["stderr"] == ""


def test_real_docker_bounded_stderr_capture():
    response = client.post(
        "/execute",
        json={
            "language": "python",
            "source_code": "import sys\nsys.stderr.buffer.write(b'B' * 1_500_000)",
            "stdin": "",
        },
    )
    assert response.status_code == 200
    result = response.json()
    assert result["status"] == "accepted"
    assert result["stderr"].endswith("...[output truncated]")
    assert len(result["stderr"]) == 262_144 + len("\n...[output truncated]")


def test_real_docker_simultaneous_bounded_streams_and_unicode():
    response = client.post(
        "/execute",
        json={
            "language": "python",
            "source_code": (
                "import sys\n"
                "sys.stdout.buffer.write('नमस्ते નમસ્તે 🔥\\n'.encode('utf-8'))\n"
                "for _ in range(300):\n"
                "    sys.stdout.buffer.write(b'1' * 4096)\n"
                "    sys.stderr.buffer.write(b'2' * 4096)\n"
            ),
            "stdin": "",
        },
    )
    assert response.status_code == 200
    result = response.json()
    assert result["status"] == "accepted"
    assert result["stdout"].startswith("नमस्ते નમસ્તે 🔥\n")
    assert result["stdout"].endswith("...[output truncated]")
    assert result["stderr"].endswith("...[output truncated]")
