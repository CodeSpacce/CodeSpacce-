"""Regression tests for synchronous compiler execution activity/achievements (BUG-0015)."""

from __future__ import annotations

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Settings, get_db, get_settings
from app.database.base import Base
from app.main import app
from app.models.user import User
from app.routes.auth import get_current_user
from app.services.compiler_client import CompilerServiceClient
from app.services.rate_limiter import COMPILER_QUOTA_LIMITER


@pytest.fixture(autouse=True)
def _cleanup():
    COMPILER_QUOTA_LIMITER.reset_for_tests()
    app.dependency_overrides.clear()
    yield
    app.dependency_overrides.clear()
    COMPILER_QUOTA_LIMITER.reset_for_tests()


def test_sync_execute_and_debug_update_activity_and_achievements(monkeypatch) -> None:
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    TestingSession = sessionmaker(bind=engine)

    with TestingSession() as seed_db:
        user = User(name="Dev", email="dev@example.com")
        seed_db.add(user)
        seed_db.commit()
        seed_db.refresh(user)
        user_id = user.id

    def _override_db():
        with TestingSession() as session:
            yield session

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_current_user] = lambda: type(
        "U", (), {"id": user_id, "name": "Dev", "email": "dev@example.com"}
    )()
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None,
        postgres_password="test_password",
        jwt_secret_key="test-jwt-secret-key-at-least-32-characters-long",
        compiler_service_url="http://127.0.0.1:8001",
        compiler_internal_token="dev-internal-secret",
    )

    monkeypatch.setattr(
        CompilerServiceClient,
        "execute",
        lambda self, payload, request_id=None: {
            "status": "accepted",
            "stdout": "42\n",
            "stderr": "",
            "compile_output": "",
            "time": 0.05,
            "memory": 2048,
        },
    )
    monkeypatch.setattr(
        CompilerServiceClient,
        "debug",
        lambda self, payload, request_id=None: {
            "status": "accepted",
            "stdout": "",
            "stderr": "",
            "events": [],
            "time": 0.04,
            "memory": 2048,
        },
    )

    client = TestClient(app)

    exec_res = client.post(
        "/compiler/execute",
        json={"language": "python", "source_code": "print(42)"},
    )
    assert exec_res.status_code == 200

    dbg_res = client.post(
        "/compiler/debug",
        json={"language": "python", "source_code": "x = 1", "breakpoints": [1]},
    )
    assert dbg_res.status_code == 200

    act_res = client.get("/activity")
    assert act_res.status_code == 200
    act_items = act_res.json()
    code_events = [item for item in act_items if item["type"] == "code_executed"]
    assert len(code_events) == 2

    # Sync telemetry IDs are not pollable async execution jobs
    sync_job_id = code_events[0]["id"].removeprefix("compiler-job-")
    assert client.get(f"/compiler/executions/{sync_job_id}").status_code == 404

    ach_res = client.get("/achievements")
    assert ach_res.status_code == 200
    runner_ach = next(a for a in ach_res.json() if a["id"] == "compiler-runner")
    assert runner_ach["current"] == 1
    assert runner_ach["unlocked"] is True
    streak_ach = next(a for a in ach_res.json() if a["id"] == "active-streak")
    assert streak_ach["current"] == 2
