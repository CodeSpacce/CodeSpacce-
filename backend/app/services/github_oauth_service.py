"""Authenticated GitHub OAuth account linking (separate from Google login)."""

from __future__ import annotations

import base64
from datetime import UTC, datetime, timedelta
import hashlib
import hmac
import secrets
from typing import Any
from urllib.parse import urlencode, urlparse

import jwt
from jwt import InvalidTokenError

from app.integrations.backend_contracts import (
    Developer4Settings,
    GitHubConnectionDTO,
    WorkspaceStoreProtocol,
)
from app.services.d4_exceptions import (
    PermissionDeniedError,
    UnauthorizedError,
    ValidationFailedError,
)
from app.services.github_client import GitHubClient
from app.services.token_crypto import TokenCrypto

GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize"


def _generate_pkce_pair() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(64)
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return verifier, challenge


def _validate_safe_redirect(redirect_to: str | None, settings: Developer4Settings) -> str:
    default_url = f"{settings.frontend_url.rstrip('/')}/dashboard"
    if not redirect_to:
        return default_url
    cleaned = redirect_to.strip()
    if cleaned.startswith("/") and not cleaned.startswith("//"):
        return f"{settings.frontend_url.rstrip('/')}{cleaned}"

    allowed = urlparse(settings.frontend_url)
    candidate = urlparse(cleaned)
    if (
        candidate.scheme.lower() in {"http", "https"}
        and candidate.scheme.lower() == allowed.scheme.lower()
        and candidate.netloc.lower() == allowed.netloc.lower()
        and candidate.username is None
        and candidate.password is None
    ):
        return cleaned
    raise ValidationFailedError("Redirect URL is not an allowed frontend origin.")


def initiate_github_connect(
    *,
    user_id: int,
    settings: Developer4Settings,
    redirect_to: str | None = None,
) -> tuple[str, str]:
    """Generate GitHub OAuth authorization URL and signed state cookie JWT."""
    client_id, _client_secret, redirect_uri = settings.require_github_oauth()
    secret = settings.require_jwt_secret()
    safe_redirect = _validate_safe_redirect(redirect_to, settings)

    state = secrets.token_urlsafe(32)
    code_verifier, code_challenge = _generate_pkce_pair()
    now = datetime.now(UTC)

    state_payload: dict[str, Any] = {
        "sub": str(user_id),
        "state": state,
        "code_verifier": code_verifier,
        "redirect_to": safe_redirect,
        "type": "github_oauth_state",
        "iat": now,
        "exp": now + timedelta(minutes=settings.github_oauth_state_expire_minutes),
    }
    state_cookie_token = jwt.encode(
        state_payload,
        secret,
        algorithm=settings.jwt_algorithm,
    )

    oauth_base = settings.github_oauth_base_url.rstrip("/")
    params = {
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "scope": settings.github_oauth_scopes,
        "state": state,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
    }
    return f"{oauth_base}/login/oauth/authorize?{urlencode(params)}", state_cookie_token


def complete_github_callback(
    store: WorkspaceStoreProtocol,
    client: GitHubClient,
    settings: Developer4Settings,
    *,
    current_user_id: int,
    code: str | None,
    state: str | None,
    state_cookie_token: str | None,
    error: str | None = None,
) -> tuple[GitHubConnectionDTO, str]:
    """Verify state, exchange OAuth code, encrypt token, and bind to current_user_id."""
    if error:
        raise ValidationFailedError(f"GitHub authorization declined: {error}")
    if not code or not state or not state_cookie_token:
        raise ValidationFailedError("Missing OAuth authorization code or state.")

    secret = settings.require_jwt_secret()
    try:
        payload = jwt.decode(
            state_cookie_token,
            secret,
            algorithms=[settings.jwt_algorithm],
            options={"require": ["sub", "state", "code_verifier", "redirect_to", "exp", "type"]},
        )
    except InvalidTokenError as exc:
        raise ValidationFailedError("Invalid or expired GitHub OAuth state.") from exc

    if payload.get("type") != "github_oauth_state":
        raise ValidationFailedError("Invalid GitHub OAuth state token type.")
    if payload.get("sub") != str(current_user_id):
        raise PermissionDeniedError("GitHub OAuth state does not belong to current user.")
    if not hmac.compare_digest(str(payload["state"]), state):
        raise ValidationFailedError("GitHub OAuth state mismatch.")

    token_payload = client.exchange_code_for_token(
        code=code,
        redirect_uri=settings.github_redirect_uri,
        code_verifier=str(payload["code_verifier"]),
    )
    account = client.get_authenticated_user(token_payload.access_token)

    crypto = TokenCrypto(settings.github_token_encryption_key)
    encrypted_token = crypto.encrypt(token_payload.access_token)

    with store.transaction():
        connection = store.upsert_github_connection(
            user_id=current_user_id,
            github_user_id=account.id,
            github_login=account.login,
            access_token_encrypted=encrypted_token,
            scopes=token_payload.scopes,
        )
    return connection, str(payload["redirect_to"])


def get_decrypted_user_token(
    store: WorkspaceStoreProtocol,
    *,
    user_id: int,
    settings: Developer4Settings,
) -> tuple[GitHubConnectionDTO, str]:
    """Retrieve and decrypt only the calling user's own GitHub token."""
    connection = store.get_github_connection(user_id)
    if connection is None:
        raise UnauthorizedError("GitHub account is not connected for this user.")
    crypto = TokenCrypto(settings.github_token_encryption_key)
    return connection, crypto.decrypt(connection.access_token_encrypted)


def disconnect_github_account(
    store: WorkspaceStoreProtocol,
    *,
    user_id: int,
) -> bool:
    """Remove local encrypted GitHub credentials for the calling user."""
    with store.transaction():
        return store.delete_github_connection(user_id)
