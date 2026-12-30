from functools import lru_cache
from pathlib import Path
from typing import Literal
from urllib.parse import quote_plus, urlparse

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]


def _normalize_origin(raw_origin: str) -> str:
    """Validate and normalize a single HTTP/HTTPS CORS origin."""
    cleaned = raw_origin.strip().rstrip("/")
    if not cleaned or cleaned == "*":
        raise ValueError("CORS origins must be explicit HTTP/HTTPS origins, not '*' or blank.")
    parsed = urlparse(cleaned)
    scheme = parsed.scheme.lower()
    if (
        scheme not in {"http", "https"}
        or not parsed.netloc
        or "*" in parsed.netloc
        or parsed.path not in {"", "/"}
        or parsed.params
        or parsed.query
        or parsed.fragment
        or parsed.username is not None
        or parsed.password is not None
    ):
        raise ValueError(f"Invalid CORS origin: {raw_origin!r}")
    return f"{scheme}://{parsed.netloc.lower()}"


_WEAK_SECRET_VALUES = frozenset(
    {
        "changeme",
        "change-me",
        "secret",
        "dev-secret",
        "local_dev_secret",
        "local-dev-secret",
        "test-secret",
        "password",
        "local_dev_password",
    }
)


_WEAK_SECRET_SUBSTRINGS = (
    "changeme",
    "change-me",
    "dev-secret",
    "local_dev_secret",
    "local-dev-secret",
    "test-secret",
    "local_dev_password",
)


def _is_weak_secret(value: str | None, *, min_length: int) -> bool:
    cleaned = (value or "").strip()
    if len(cleaned) < min_length:
        return True
    lowered = cleaned.lower()
    if (
        lowered in _WEAK_SECRET_VALUES
        or any(sub in lowered for sub in _WEAK_SECRET_SUBSTRINGS)
        or len(set(cleaned)) < 6
    ):
        return True
    return False


class Settings(BaseSettings):
    """Unified application configuration loaded from environment variables and .env."""

    # Runtime environment
    environment: Literal["development", "test", "staging", "production"] = "development"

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
    cors_allowed_origins: list[str] | str = Field(default_factory=list)
    frontend_auth_redirect_path: str = "/dashboard"
    frontend_reset_password_path: str = "/reset-password"
    cookie_secure: bool = False
    cookie_samesite: Literal["lax", "strict", "none"] = "lax"
    cookie_domain: str | None = None
    refresh_cookie_name: str = "refresh_token"
    oauth_state_cookie_name: str = "oauth_state"
    oauth_state_expire_minutes: int = 10

    # File & Export limits (Developer 4)
    max_request_body_bytes: int = Field(default=2_097_152, ge=1024)
    max_compiler_proxy_body_bytes: int = Field(default=16_777_216, ge=1024)
    max_file_content_bytes: int = Field(default=1_048_576, ge=1024)
    max_folder_depth: int = Field(default=20, ge=1, le=100)
    max_project_files: int = Field(default=500, ge=1)
    max_export_archive_bytes: int = Field(default=26_214_400, ge=1024)
    max_export_file_count: int = Field(default=1000, ge=1)
    export_spool_threshold_bytes: int = Field(default=5_242_880, ge=65536)

    # Authentication Rate Limiting
    auth_rate_limit_window_seconds: int = Field(default=300, ge=1)
    auth_login_max_attempts_per_ip: int = Field(default=20, ge=1)
    auth_login_max_attempts_per_account: int = Field(default=10, ge=1)
    auth_register_max_attempts_per_ip: int = Field(default=10, ge=1)
    auth_register_max_attempts_per_account: int = Field(default=5, ge=1)
    auth_password_reset_max_attempts_per_ip: int = Field(default=10, ge=1)
    auth_password_reset_max_attempts_per_account: int = Field(default=5, ge=1)
    # Enable ONLY when backend is strictly isolated behind a trusted reverse proxy
    # (e.g., Nginx setting X-Real-IP $remote_addr / appending X-Forwarded-For).
    trust_proxy_headers: bool = False

    # GitHub OAuth 2.0, API & Token Encryption (Developer 4)
    github_client_id: str | None = None
    github_client_secret: str | None = None
    github_redirect_uri: str = "http://localhost:8000/github/callback"
    github_oauth_scopes: str = "read:user repo"
    github_token_encryption_key: str | None = None
    github_api_base_url: str = "https://api.github.com"
    github_oauth_base_url: str = "https://github.com"
    github_api_timeout_seconds: float = Field(default=15.0, gt=0.5)
    github_max_retries: int = Field(default=2, ge=0, le=5)
    github_max_import_bytes: int = Field(default=15_728_640, ge=1024)
    github_max_import_files: int = Field(default=300, ge=1)
    github_oauth_state_cookie_name: str = "github_oauth_state"
    github_oauth_state_expire_minutes: int = Field(default=10, ge=1, le=60)

    # SMTP Email & Password Reset / Registration OTP
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_username: str | None = None
    smtp_password: str | None = None
    smtp_from_email: str | None = None
    smtp_use_tls: bool = True
    smtp_use_ssl: bool = False
    smtp_timeout_seconds: float = 10.0
    password_reset_expire_minutes: int = 30
    otp_expire_minutes: int = 10
    otp_resend_cooldown_seconds: int = 30
    otp_max_attempts: int = 5
    otp_resend_window_minutes: int = 15
    otp_max_resends_per_window: int = 5

    # Compiler Engine Proxy & Quotas
    compiler_service_url: str = "http://localhost:8001"
    compiler_internal_token: str | None = None
    compiler_timeout_seconds: float = Field(default=95.0, gt=5.0)
    compiler_rate_limit_requests: int = Field(default=30, ge=1)
    compiler_rate_limit_window_seconds: int = Field(default=60, ge=1)
    compiler_max_concurrent_per_user: int = Field(default=2, ge=1)

    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
        hide_input_in_errors=True,
    )

    @model_validator(mode="after")
    def validate_cookie_and_cors_security(self) -> "Settings":
        """Reject insecure SameSite=None cookie settings, invalid SMTP TLS flags, and malformed CORS origins."""
        if self.cookie_samesite == "none" and not self.cookie_secure:
            raise ValueError(
                "COOKIE_SECURE must be true when COOKIE_SAMESITE is set to 'none'."
            )
        if self.smtp_use_tls and self.smtp_use_ssl:
            raise ValueError("SMTP_USE_TLS and SMTP_USE_SSL cannot both be true.")
        if self.password_reset_expire_minutes < 1:
            raise ValueError("PASSWORD_RESET_EXPIRE_MINUTES must be at least 1.")
        parsed_compiler = urlparse((self.compiler_service_url or "").strip())
        if parsed_compiler.scheme.lower() not in {"http", "https"} or not parsed_compiler.netloc:
            raise ValueError(
                "COMPILER_SERVICE_URL must be an HTTP or HTTPS URL (never a local socket path)."
            )
        # Validate frontend_url and any configured CORS origins eagerly.
        resolved_origins = self.cors_origins

        if self.environment in {"production", "staging"}:
            if _is_weak_secret(self.jwt_secret_key, min_length=32):
                raise ValueError(
                    "JWT_SECRET_KEY must be a strong secret (>= 32 chars) in production/staging."
                )
            if _is_weak_secret(self.compiler_internal_token, min_length=16):
                raise ValueError(
                    "COMPILER_INTERNAL_TOKEN must be configured with a strong secret (>= 16 chars) in production/staging."
                )
            if not self.cookie_secure:
                raise ValueError(
                    "COOKIE_SECURE must be true in production/staging."
                )
            if self.sql_echo:
                raise ValueError(
                    "SQL_ECHO must be false in production/staging."
                )
            db_url = self.resolved_database_url
            if db_url.lower().startswith("sqlite"):
                raise ValueError(
                    "SQLite DATABASE_URL is not permitted in production/staging."
                )
            for origin in resolved_origins:
                if not origin.startswith("https://"):
                    raise ValueError(
                        "Production/staging CORS origins and FRONTEND_URL must use https://."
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
        """Return deduplicated list of allowed frontend CORS origins."""
        origins: list[str] = [_normalize_origin(self.frontend_url)]
        raw = self.cors_allowed_origins
        extra_items = raw.split(",") if isinstance(raw, str) else list(raw)
        for item in extra_items:
            if not item or not item.strip():
                continue
            normalized = _normalize_origin(item)
            if normalized not in origins:
                origins.append(normalized)
        return origins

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

    def require_github_oauth(self) -> tuple[str, str, str]:
        """Return (client_id, client_secret, redirect_uri) for GitHub OAuth or fail explicitly."""
        client_id = (self.github_client_id or "").strip()
        client_secret = (self.github_client_secret or "").strip()
        redirect_uri = (self.github_redirect_uri or "").strip()
        if not client_id or not client_secret:
            raise ValueError(
                "GitHub OAuth credentials are not configured "
                "(set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET)."
            )
        parsed = urlparse(redirect_uri)
        if parsed.scheme.lower() not in {"http", "https"} or not parsed.netloc or parsed.fragment:
            raise ValueError(
                "GITHUB_REDIRECT_URI must be a valid HTTP/HTTPS URL without a fragment."
            )
        return client_id, client_secret, redirect_uri

    def require_smtp_config(self) -> tuple[str, int, str]:
        """Return (host, port, from_email) or fail explicitly."""
        if not self.smtp_host or not self.smtp_from_email:
            raise ValueError(
                "SMTP email configuration is missing "
                "(set SMTP_HOST and SMTP_FROM_EMAIL)."
            )
        return self.smtp_host.strip(), self.smtp_port, self.smtp_from_email.strip()

    def build_password_reset_url(self, raw_token: str) -> str:
        """Build the frontend password-reset URL carrying the raw single-use token."""
        base = self.frontend_url.rstrip("/")
        path = self.frontend_reset_password_path
        if not path.startswith("/"):
            path = f"/{path}"
        return f"{base}{path}?token={quote_plus(raw_token)}"

    def require_github_oauth_config(self) -> tuple[str, str, str]:
        """Alias for require_github_oauth()."""
        return self.require_github_oauth()

    @classmethod
    def from_app_settings(cls, settings: "Settings") -> "Settings":
        """Preserve compatibility with Developer4Settings.from_app_settings(app_settings)."""
        if isinstance(settings, cls):
            return settings
        return cls(_env_file=None, **settings.model_dump())


@lru_cache
def get_settings() -> Settings:
    """Return cached settings instance."""
    return Settings()
