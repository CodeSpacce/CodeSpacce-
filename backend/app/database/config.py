from functools import lru_cache
from pathlib import Path
from typing import Literal
from urllib.parse import quote_plus

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    """Application configuration loaded from environment variables."""

    # Database
    postgres_db: str = "coding_platform"
    postgres_user: str = "platform_user"
    postgres_password: str | None = None
    postgres_host: str = "localhost"
    postgres_port: int = 5432
    database_url: str | None = None
    sql_echo: bool = False

    # Google OAuth 2.0 / OIDC
    google_client_id: str | None = None
    google_client_secret: str | None = None
    google_redirect_uri: str = "http://localhost:8000/auth/google/callback"

    # JWT & Refresh Sessions
    jwt_secret_key: str | None = None
    jwt_algorithm: Literal["HS256", "HS384", "HS512"] = "HS256"
    access_token_expire_minutes: int = 15
    refresh_token_expire_days: int = 7

    # Frontend, CORS & Cookies
    frontend_url: str = "http://localhost:5173"
    frontend_auth_redirect_path: str = "/dashboard"
    cookie_secure: bool = False
    cookie_samesite: Literal["lax", "strict", "none"] = "lax"
    cookie_domain: str | None = None
    refresh_cookie_name: str = "refresh_token"
    oauth_state_cookie_name: str = "oauth_state"
    oauth_state_expire_minutes: int = 10

    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @model_validator(mode="after")
    def validate_cookie_security(self) -> "Settings":
        """Reject insecure SameSite=None cookie configuration."""
        if self.cookie_samesite == "none" and not self.cookie_secure:
            raise ValueError(
                "COOKIE_SECURE must be true when COOKIE_SAMESITE is set to 'none'."
            )
        return self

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

    @property
    def cors_origins(self) -> list[str]:
        """Return allowed frontend origins for CORS."""
        return [self.frontend_url.rstrip("/")]

    @property
    def frontend_auth_redirect_url(self) -> str:
        """Return the full frontend URL to redirect to after OAuth login."""
        base = self.frontend_url.rstrip("/")
        path = self.frontend_auth_redirect_path
        if not path.startswith("/"):
            path = f"/{path}"
        return f"{base}{path}"

    def require_jwt_secret(self) -> str:
        """Return the configured JWT signing secret or fail explicitly."""
        if not self.jwt_secret_key or len(self.jwt_secret_key.strip()) < 32:
            raise ValueError(
                "JWT_SECRET_KEY must be configured with at least 32 characters."
            )
        return self.jwt_secret_key

    def require_google_oauth_config(self) -> tuple[str, str, str]:
        """Return (client_id, client_secret, redirect_uri) or fail explicitly."""
        if not self.google_client_id or not self.google_client_secret:
            raise ValueError(
                "Google OAuth credentials are not configured "
                "(set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)."
            )
        return (
            self.google_client_id,
            self.google_client_secret,
            self.google_redirect_uri,
        )


@lru_cache
def get_settings() -> Settings:
    """Return cached settings instance."""
    return Settings()
