import pytest
from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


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
            "language": "ruby",
            "source_code": "puts 'Hello'",
        },
    )

    assert response.status_code == 400
    assert response.json()["detail"] == (
        "Currently supported languages: Python, C, C++, Java"
    )


def test_missing_stdin_uses_default_value():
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
