from collections.abc import Generator
from datetime import UTC, datetime, timedelta
import uuid

from fastapi.testclient import TestClient
import pytest
from sqlalchemy.orm import Session

from app.database import Settings, engine, get_db, get_settings
from app.main import app
from app.models import AuthSession, User
from app.services.rate_limiter import AUTH_RATE_LIMITER
from app.services.security import create_access_token, hash_refresh_token


@pytest.fixture(autouse=True)
def _reset_auth_rate_limiter() -> Generator[None, None, None]:
    AUTH_RATE_LIMITER.reset_for_tests()
    try:
        yield
    finally:
        AUTH_RATE_LIMITER.reset_for_tests()

WORKSPACE_TEST_JWT_SECRET = "workspace-test-jwt-secret-key-at-least-32-chars"


def make_workspace_test_settings() -> Settings:
    return Settings(
        _env_file=None,
        postgres_password="local_dev_password",
        jwt_secret_key=WORKSPACE_TEST_JWT_SECRET,
        access_token_expire_minutes=15,
        refresh_token_expire_days=7,
        frontend_url="http://localhost:5173",
        cookie_secure=False,
        cookie_samesite="lax",
    )


@pytest.fixture()
def workspace_db() -> Generator[Session, None, None]:
    connection = engine.connect()
    transaction = connection.begin()
    session = Session(bind=connection, join_transaction_mode="create_savepoint")
    try:
        yield session
    finally:
        session.close()
        transaction.rollback()
        connection.close()


@pytest.fixture()
def workspace_settings() -> Settings:
    return make_workspace_test_settings()


@pytest.fixture()
def workspace_client(
    workspace_db: Session,
    workspace_settings: Settings,
) -> Generator[TestClient, None, None]:
    app.dependency_overrides[get_db] = lambda: workspace_db
    app.dependency_overrides[get_settings] = lambda: workspace_settings
    try:
        with TestClient(app) as test_client:
            yield test_client
    finally:
        app.dependency_overrides.clear()


def issue_auth_headers(
    db: Session,
    settings: Settings,
    *,
    name: str,
    email: str,
    google_id: str,
) -> tuple[User, dict[str, str]]:
    user = User(name=name, email=email, google_id=google_id)
    db.add(user)
    db.flush()

    session = AuthSession(
        user_id=user.id,
        family_id=uuid.uuid4(),
        refresh_token_hash=hash_refresh_token(f"refresh-{google_id}-{uuid.uuid4()}"),
        expires_at=datetime.now(UTC) + timedelta(days=1),
    )
    db.add(session)
    db.flush()

    token, _expires_in = create_access_token(
        user_id=user.id,
        session_id=session.id,
        settings=settings,
    )
    return user, {"Authorization": f"Bearer {token}"}


@pytest.fixture()
def owner_headers(
    workspace_db: Session,
    workspace_settings: Settings,
) -> dict[str, str]:
    _user, headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="Owner User",
        email="owner@example.com",
        google_id="google-owner-1",
    )
    return headers


@pytest.fixture()
def other_user_headers(
    workspace_db: Session,
    workspace_settings: Settings,
) -> dict[str, str]:
    _user, headers = issue_auth_headers(
        workspace_db,
        workspace_settings,
        name="Other User",
        email="other@example.com",
        google_id="google-other-2",
    )
    return headers
