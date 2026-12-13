from functools import lru_cache
from pathlib import Path
from urllib.parse import quote_plus

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    """Application database configuration loaded from environment variables."""

    postgres_db: str = "coding_platform"
    postgres_user: str = "platform_user"
    postgres_password: str | None = None
    postgres_host: str = "localhost"
    postgres_port: int = 5432
    database_url: str | None = None
    sql_echo: bool = False

    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def resolved_database_url(self) -> str:
        """Return explicit DATABASE_URL or build a psycopg 3 PostgreSQL URL."""
        if self.database_url:
            return self.database_url

        if not self.postgres_password:
            raise ValueError(
                "Database configuration missing: set DATABASE_URL or POSTGRES_PASSWORD."
            )

        encoded_user = quote_plus(self.postgres_user)
        encoded_password = quote_plus(self.postgres_password)
        return (
            f"postgresql+psycopg://{encoded_user}:{encoded_password}"
            f"@{self.postgres_host}:{self.postgres_port}/{self.postgres_db}"
        )


@lru_cache
def get_settings() -> Settings:
    """Return cached settings instance."""
    return Settings()
