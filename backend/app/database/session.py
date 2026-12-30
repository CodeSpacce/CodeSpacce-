from collections.abc import Generator
from typing import Any

from sqlalchemy import create_engine, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

from app.database.config import get_settings

settings = get_settings()

_engine_kwargs: dict[str, Any] = {
    "echo": settings.sql_echo,
    "pool_pre_ping": True,
}
if not settings.resolved_database_url.startswith("sqlite"):
    _engine_kwargs["pool_recycle"] = 1800
    _engine_kwargs["pool_timeout"] = 30

engine = create_engine(
    settings.resolved_database_url,
    **_engine_kwargs,
)

SessionLocal = sessionmaker(
    bind=engine,
    autocommit=False,
    autoflush=False,
    expire_on_commit=False,
)


def get_db() -> Generator[Session, None, None]:
    """Yield a database session per request and ensure it is closed afterward."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def check_database_connection() -> bool:
    """Verify database connectivity with a lightweight SELECT 1 query."""
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
        return True
    except SQLAlchemyError:
        return False


def close_database_connections() -> None:
    """Dispose the SQLAlchemy engine connection pool on application shutdown."""
    engine.dispose()
