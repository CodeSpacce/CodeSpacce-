from pathlib import Path

from pydantic import ValidationError
import pytest

from app.database.config import BACKEND_DIR, Settings, get_settings
from app.integrations.backend_contracts import Developer4Settings, get_d4_settings


def test_unified_settings_aliases_and_defaults(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    for env_var in (
        "POSTGRES_DB",
        "POSTGRES_USER",
        "POSTGRES_PASSWORD",
        "POSTGRES_HOST",
        "POSTGRES_PORT",
        "DATABASE_URL",
        "JWT_SECRET_KEY",
        "GOOGLE_CLIENT_ID",
        "GOOGLE_CLIENT_SECRET",
        "GITHUB_CLIENT_ID",
        "GITHUB_CLIENT_SECRET",
        "GITHUB_REDIRECT_URI",
        "GITHUB_TOKEN_ENCRYPTION_KEY",
        "MAX_FILE_CONTENT_BYTES",
        "MAX_EXPORT_ARCHIVE_BYTES",
        "FRONTEND_URL",
        "CORS_ALLOWED_ORIGINS",
    ):
        monkeypatch.delenv(env_var, raising=False)

    assert Developer4Settings is Settings
    assert get_d4_settings is get_settings

    settings = Settings(_env_file=None)
    assert settings.postgres_db == "coding_platform"
    assert settings.postgres_user == "platform_user"
    assert settings.postgres_password is None
    assert settings.jwt_secret_key is None
    assert settings.google_client_id is None
    assert settings.github_client_id is None
    assert settings.github_token_encryption_key is None
    assert settings.max_file_content_bytes == 1_048_576
    assert settings.max_export_archive_bytes == 26_214_400
    assert settings.github_redirect_uri == "http://localhost:8000/github/callback"
    assert settings.cors_origins == ["http://localhost:5173"]


def test_settings_loads_backend_env_consistently(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    env_file = BACKEND_DIR / ".env"
    if not env_file.exists():
        pytest.skip("backend/.env not present")

    monkeypatch.chdir(tmp_path)
    settings = Settings()
    assert settings.postgres_db == "coding_platform"
    assert settings.resolved_database_url.startswith("postgresql+")


def test_multiple_cors_origins_including_localhost_and_127(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("FRONTEND_URL", "http://localhost:5173/")
    monkeypatch.setenv(
        "CORS_ALLOWED_ORIGINS",
        "http://localhost:5173, http://127.0.0.1:5173/ , http://127.0.0.1:5173",
    )
    settings = Settings(_env_file=None)
    assert settings.cors_origins == [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]

    list_settings = Settings(
        _env_file=None,
        frontend_url="http://localhost:5173",
        cors_allowed_origins=["http://127.0.0.1:5173"],
    )
    assert list_settings.cors_origins == [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]


@pytest.mark.parametrize(
    "bad_origin",
    [
        "*",
        "not-a-url",
        "ftp://localhost:5173",
        "http://localhost:5173/subpath",
        "http://user:pass@localhost:5173",
    ],
)
def test_invalid_cors_origins_rejected(bad_origin: str) -> None:
    with pytest.raises(ValidationError):
        Settings(_env_file=None, cors_allowed_origins=bad_origin)


def test_invalid_cookie_and_missing_optional_github_config(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    for env_var in ("GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "GITHUB_REDIRECT_URI"):
        monkeypatch.delenv(env_var, raising=False)

    with pytest.raises(ValidationError, match="COOKIE_SECURE"):
        Settings(_env_file=None, cookie_samesite="none", cookie_secure=False)

    settings = Settings(_env_file=None)
    with pytest.raises(ValueError, match="GITHUB_CLIENT_ID"):
        settings.require_github_oauth()

    configured = Settings(
        _env_file=None,
        github_client_id="gh-id",
        github_client_secret="gh-secret",
    )
    assert configured.require_github_oauth() == (
        "gh-id",
        "gh-secret",
        "http://localhost:8000/github/callback",
    )
