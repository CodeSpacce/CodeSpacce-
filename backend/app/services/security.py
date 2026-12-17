import base64
from datetime import UTC, datetime, timedelta
import hashlib
import secrets
from typing import Any
import uuid

import jwt
from jwt import InvalidTokenError

from app.database.config import Settings


class TokenValidationError(Exception):
    """Raised when a JWT or state token is missing, malformed, or expired."""


def generate_refresh_token() -> str:
    """Generate a high-entropy opaque refresh token."""
    return secrets.token_urlsafe(48)


def hash_refresh_token(refresh_token: str) -> str:
    """Hash a refresh token with SHA-256 for database storage."""
    return hashlib.sha256(refresh_token.encode("utf-8")).hexdigest()


def generate_pkce_pair() -> tuple[str, str]:
    """Generate a PKCE (code_verifier, S256 code_challenge) pair."""
    code_verifier = secrets.token_urlsafe(64)
    digest = hashlib.sha256(code_verifier.encode("ascii")).digest()
    code_challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return code_verifier, code_challenge


def create_access_token(
    *,
    user_id: int,
    session_id: uuid.UUID,
    settings: Settings,
) -> tuple[str, int]:
    """Create a short-lived signed JWT access token and return (token, expires_in_seconds)."""
    secret = settings.require_jwt_secret()
    expires_in = settings.access_token_expire_minutes * 60
    now = datetime.now(UTC)
    payload: dict[str, Any] = {
        "sub": str(user_id),
        "sid": str(session_id),
        "type": "access",
        "iat": now,
        "exp": now + timedelta(seconds=expires_in),
        "jti": str(uuid.uuid4()),
    }
    token = jwt.encode(payload, secret, algorithm=settings.jwt_algorithm)
    return token, expires_in


def decode_access_token(token: str, settings: Settings) -> dict[str, Any]:
    """Decode and validate a JWT access token."""
    secret = settings.require_jwt_secret()
    try:
        payload = jwt.decode(
            token,
            secret,
            algorithms=[settings.jwt_algorithm],
            options={"require": ["sub", "sid", "exp", "iat", "type"]},
        )
    except InvalidTokenError as exc:
        raise TokenValidationError("Invalid or expired access token.") from exc

    if payload.get("type") != "access":
        raise TokenValidationError("Invalid token type.")

    return payload


def create_oauth_state_token(
    *,
    state: str,
    nonce: str,
    code_verifier: str,
    settings: Settings,
) -> str:
    """Sign short-lived OAuth state, OIDC nonce, and PKCE verifier into a cookie token."""
    secret = settings.require_jwt_secret()
    now = datetime.now(UTC)
    payload: dict[str, Any] = {
        "state": state,
        "nonce": nonce,
        "code_verifier": code_verifier,
        "type": "oauth_state",
        "iat": now,
        "exp": now + timedelta(minutes=settings.oauth_state_expire_minutes),
    }
    return jwt.encode(payload, secret, algorithm=settings.jwt_algorithm)


def decode_oauth_state_token(token: str, settings: Settings) -> dict[str, Any]:
    """Validate and decode the signed OAuth state cookie token."""
    secret = settings.require_jwt_secret()
    try:
        payload = jwt.decode(
            token,
            secret,
            algorithms=[settings.jwt_algorithm],
            options={"require": ["state", "nonce", "code_verifier", "exp", "type"]},
        )
    except InvalidTokenError as exc:
        raise TokenValidationError("Invalid or expired OAuth state.") from exc

    if payload.get("type") != "oauth_state":
        raise TokenValidationError("Invalid OAuth state token type.")

    return payload
