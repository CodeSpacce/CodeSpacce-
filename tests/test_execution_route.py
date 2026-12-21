import pytest

import app.routes.execution as execution_route
from app.schemas.execution import ExecutionRequest


@pytest.mark.parametrize(
    "language,executor_name",
    [
        ("python", "execute_python"),
        ("c", "execute_c"),
        ("cpp", "execute_cpp"),
        ("java", "execute_java"),
        ("javascript", "execute_javascript"),
        ("php", "execute_php"),
        ("ruby", "execute_ruby"),
        ("go", "execute_go"),
    ],
)
def test_language_dispatch(monkeypatch, language, executor_name):
    expected = {
        "status": "accepted",
        "stdout": "Hello World",
        "stderr": "",
        "compile_output": "",
        "time": 0.5,
        "memory": None,
    }

    def fake_executor(source_code, stdin):
        assert source_code == "test code"
        assert stdin == "Neel"
        return expected

    monkeypatch.setattr(execution_route, executor_name, fake_executor)

    request = ExecutionRequest(
        language=language,
        source_code="test code",
        stdin="Neel",
    )

    result = execution_route.execute_code(request)

    assert result == expected


def test_language_is_case_insensitive(monkeypatch):
    def fake_python(source_code, stdin):
        return {"status": "accepted", "stdout": "Hello"}

    monkeypatch.setattr(execution_route, "execute_python", fake_python)

    request = ExecutionRequest(
        language="PYTHON",
        source_code="print('Hello')",
    )

    result = execution_route.execute_code(request)

    assert result["status"] == "accepted"
    assert result["stdout"] == "Hello"


def test_unsupported_language():
    request = ExecutionRequest(
        language="rust",
        source_code='fn main() { println!("Hello"); }',
    )

    with pytest.raises(Exception) as error:
        execution_route.execute_code(request)

    assert getattr(error.value, "status_code", None) == 400
