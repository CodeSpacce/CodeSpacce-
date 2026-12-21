import pytest
from fastapi.testclient import TestClient
import app.routes.execution as execution_route
from app.main import app
from app.services.languages import supported_languages_detail

client = TestClient(app)


def test_home_endpoint():
    response = client.get("/")

    assert response.status_code == 200
    assert response.json() == {"message": "Local Compiler Engine is running"}


def test_health_endpoint():
    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "healthy", "service": "compiler-engine"}


def test_languages_endpoint(monkeypatch):
    monkeypatch.setattr("app.services.languages.is_docker_image_local", lambda _img: True)
    response = client.get("/languages")

    assert response.status_code == 200
    assert response.json() == {
        "languages": ["python", "c", "cpp", "java", "javascript", "php", "ruby", "go"]
    }


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"source_code": "print('Hello')"},
        {"language": "python"},
        {"language": "", "source_code": "print('Hello')"},
        {"language": "python", "source_code": ""},
        {"language": "python", "source_code": None},
        {"language": 123, "source_code": "print('Hello')"},
	{"language": "   ", "source_code": "print('Hello')"},
        {"language": "python", "source_code": "   "},
    ],
)
def test_invalid_execution_request(payload):
    response = client.post("/execute", json=payload)

    assert response.status_code == 422


def test_unsupported_language():
    response = client.post(
        "/execute",
        json={
            "language": "kotlin",
            "source_code": 'fun main() { println("Hello") }',
        },
    )

    assert response.status_code == 400
    assert response.json()["detail"] == supported_languages_detail()


def test_missing_stdin_uses_default_value(monkeypatch):
    def fake_python(source_code, stdin):
        assert source_code == "print('Hello')"
        assert stdin == ""
        return {
            "status": "accepted",
            "stdout": "Hello\n",
            "stderr": "",
            "compile_output": "",
            "time": 0.1,
            "memory": None,
        }

    monkeypatch.setattr(execution_route, "execute_python", fake_python)

    response = client.post(
        "/execute",
        json={
            "language": "python",
            "source_code": "print('Hello')",
        },
    )

    assert response.status_code == 200
    assert response.json()["status"] == "accepted"
    assert response.json()["stdout"].strip() == "Hello"


def test_invalid_json_returns_422():
    response = client.post(
        "/execute",
        content="{bad json",
        headers={"Content-Type": "application/json"},
    )

    assert response.status_code == 422


@pytest.mark.parametrize(
    "payload",
    [
        {"language": "x" * 51, "source_code": "print(1)"},
        {"language": "python", "source_code": "x" * 1_048_577},
        {"language": "python", "source_code": "print(1)", "stdin": "x" * 1_048_577},
    ],
)
def test_oversized_fields_return_422(payload):
    response = client.post("/execute", json=payload)

    assert response.status_code == 422


def test_language_whitespace_is_stripped(monkeypatch):
    def fake_python(source_code, stdin):
        return {
            "status": "accepted",
            "stdout": "ok\n",
            "stderr": "",
            "compile_output": "",
            "time": 0.1,
            "memory": None,
        }

    monkeypatch.setattr(execution_route, "execute_python", fake_python)

    response = client.post(
        "/execute",
        json={
            "language": "  python  ",
            "source_code": "print('ok')",
        },
    )

    assert response.status_code == 200
    assert response.json()["status"] == "accepted"
