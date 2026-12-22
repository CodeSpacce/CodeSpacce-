import base64
from datetime import UTC, datetime, timedelta
import hashlib
import secrets
from typing import Any
import uuid

import jwt
from jwt import InvalidTokenError

from app.database.config import Settings

SCRYPT_N = 2**14
SCRYPT_R = 8
SCRYPT_P = 1
SCRYPT_KEY_LEN = 32
SCRYPT_MAXMEM = 64 * 1024 * 1024


class TokenValidationError(Exception):
    """Raised when a JWT or state token is missing, malformed, or expired."""


def generate_refresh_token() -> str:
    """Generate a high-entropy opaque refresh token."""
    return secrets.token_urlsafe(48)


def hash_refresh_token(refresh_token: str) -> str:
    """Hash a refresh token with SHA-256 for database storage."""
    return hashlib.sha256(refresh_token.encode("utf-8")).hexdigest()


def generate_password_reset_token() -> str:
    """Generate a high-entropy opaque password reset token."""
    return secrets.token_urlsafe(48)


def hash_password_reset_token(reset_token: str) -> str:
    """Hash a password reset token with SHA-256 for single-use DB verification."""
    return hashlib.sha256(reset_token.encode("utf-8")).hexdigest()


def generate_email_otp(length: int = 4) -> str:
    """Generate a zero-padded numeric CSPRNG OTP code."""
    return f"{secrets.randbelow(10 ** length):0{length}d}"


def hash_email_otp(otp_id: uuid.UUID, code: str) -> str:
    """Hash an OTP bound to its record ID so identical digits never share hashes."""
    return hashlib.sha256(f"{otp_id}:{code}".encode("utf-8")).hexdigest()


def hash_password(password: str) -> str:
    """Hash a plaintext password using salted memory-hard scrypt."""
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=SCRYPT_N,
        r=SCRYPT_R,
        p=SCRYPT_P,
        dklen=SCRYPT_KEY_LEN,
        maxmem=SCRYPT_MAXMEM,
    )
    b64_salt = base64.urlsafe_b64encode(salt).decode("ascii")
    b64_digest = base64.urlsafe_b64encode(digest).decode("ascii")
    return f"scrypt${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}${b64_salt}${b64_digest}"


def verify_password(password: str, stored_hash: str | None) -> bool:
    """Verify a plaintext password against a stored scrypt digest in constant time."""
    if not stored_hash:
        return False
    parts = stored_hash.split("$")
    if len(parts) != 6 or parts[0] != "scrypt":
        return False
    try:
        n = int(parts[1])
        r = int(parts[2])
        p = int(parts[3])
        salt = base64.urlsafe_b64decode(parts[4].encode("ascii"))
        expected = base64.urlsafe_b64decode(parts[5].encode("ascii"))
    except (ValueError, TypeError):
        return False

    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=n,
        r=r,
        p=p,
        dklen=len(expected),
        maxmem=SCRYPT_MAXMEM,
    )
    return secrets.compare_digest(derived, expected)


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
    intent: str = "login",
    settings: Settings,
) -> str:
    """Sign short-lived OAuth state, OIDC nonce, PKCE verifier, and intent into a cookie token."""
    if intent not in ("login", "signup"):
        raise ValueError("Invalid Google OAuth intent.")
    secret = settings.require_jwt_secret()
    now = datetime.now(UTC)
    payload: dict[str, Any] = {
        "state": state,
        "nonce": nonce,
        "code_verifier": code_verifier,
        "intent": intent,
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
            options={"require": ["state", "nonce", "code_verifier", "intent", "exp", "type"]},
        )
    except InvalidTokenError as exc:
        raise TokenValidationError("Invalid or expired OAuth state.") from exc

    if payload.get("type") != "oauth_state":
        raise TokenValidationError("Invalid OAuth state token type.")

    if payload.get("intent") not in ("login", "signup"):
        raise TokenValidationError("Invalid OAuth intent claim.")

    return payload
