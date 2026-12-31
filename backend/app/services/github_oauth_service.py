"""Authenticated GitHub OAuth account linking (separate from Google login)."""

from __future__ import annotations

import base64
from datetime import UTC, datetime, timedelta
import hashlib
import hmac
import logging
import re
import secrets
from typing import Any
from urllib.parse import urlencode, urlparse

import jwt
from jwt import InvalidTokenError

from app.database.config import Settings
from app.integrations.backend_contracts import (
    Developer4Settings,
    GitHubConnectionDTO,
    WorkspaceStoreProtocol,
)
from app.services.d4_exceptions import (
    ConfigurationError,
    PermissionDeniedError,
    UnauthorizedError,
    ValidationFailedError,
)
from app.services.github_client import GitHubClient
from app.services.token_crypto import MissingEncryptionKeyError, TokenCrypto, TokenDecryptionError

GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize"
_PKCE_VERIFIER_RE = re.compile(r"^[A-Za-z0-9._~-]{43,128}$")
logger = logging.getLogger(__name__)


def _ensure_utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt


def _hash_oauth_state(state: str) -> str:
    return hashlib.sha256(state.encode("utf-8")).hexdigest()


def _compute_s256_code_challenge(code_verifier: str) -> str:
    digest = hashlib.sha256(code_verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def _generate_pkce_pair() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(64)
    challenge = _compute_s256_code_challenge(verifier)
    return verifier, challenge


def _validate_safe_redirect(redirect_to: str | None, settings: Settings) -> str:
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
    store: WorkspaceStoreProtocol,
    *,
    user_id: int,
    settings: Settings,
    redirect_to: str | None = None,
) -> tuple[str, str]:
    """Generate GitHub OAuth URL, store server-side PKCE transaction, and sign state cookie."""
    try:
        client_id, _client_secret, redirect_uri = settings.require_github_oauth()
        secret = settings.require_jwt_secret()
        # Validate encryption key before sending the user to GitHub so callback won't fail mid-flow.
        TokenCrypto(settings.github_token_encryption_key)
    except ValueError as exc:
        raise ConfigurationError(str(exc)) from exc

    safe_redirect = _validate_safe_redirect(redirect_to, settings)

    state = secrets.token_urlsafe(32)
    jti = secrets.token_urlsafe(24)
    code_verifier, code_challenge = _generate_pkce_pair()
    now = datetime.now(UTC)
    expires_at = now + timedelta(minutes=settings.github_oauth_state_expire_minutes)

    with store.transaction():
        store.create_github_oauth_transaction(
            jti=jti,
            user_id=user_id,
            state_hash=_hash_oauth_state(state),
            code_verifier=code_verifier,
            code_challenge=code_challenge,
            redirect_uri=redirect_uri,
            redirect_to=safe_redirect,
            expires_at=expires_at,
        )

    state_payload: dict[str, Any] = {
        "sub": str(user_id),
        "jti": jti,
        "state": state,
        "code_challenge": code_challenge,
        "redirect_to": safe_redirect,
        "type": "github_oauth_state",
        "iat": now,
        "exp": expires_at,
    }
    state_cookie_token = jwt.encode(
        state_payload,
        secret,
        algorithm=settings.jwt_algorithm,
    )

    oauth_base = settings.github_oauth_base_url.rstrip("/")
    scopes = " ".join(settings.github_oauth_scopes.split())
    params = {
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "scope": scopes,
        "state": state,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
    }
    return f"{oauth_base}/login/oauth/authorize?{urlencode(params)}", state_cookie_token


def _best_effort_consume_on_decline(
    store: WorkspaceStoreProtocol,
    *,
    state_cookie_token: str | None,
    settings: Settings | Developer4Settings,
) -> None:
    if not state_cookie_token or not settings.jwt_secret_key:
        return
    try:
        payload = jwt.decode(
            state_cookie_token,
            settings.jwt_secret_key,
            algorithms=[settings.jwt_algorithm],
            options={"require": ["jti", "type"]},
        )
    except InvalidTokenError:
        return
    if payload.get("type") != "github_oauth_state":
        return
    jti = str(payload.get("jti") or "").strip()
    if not jti:
        return
    with store.transaction():
        store.mark_github_oauth_transaction_consumed(jti, consumed_at=datetime.now(UTC))


def complete_github_callback(
    store: WorkspaceStoreProtocol,
    client: GitHubClient,
    settings: Settings,
    *,
    code: str | None,
    state: str | None,
    state_cookie_token: str | None,
    error: str | None = None,
) -> tuple[GitHubConnectionDTO, str]:
    """Authenticate callback via signed state cookie + server-side PKCE transaction."""
    if error:
        _best_effort_consume_on_decline(
            store,
            state_cookie_token=state_cookie_token,
            settings=settings,
        )
        cleaned_error = error.strip()[:100]
        raise ValidationFailedError(f"GitHub authorization declined: {cleaned_error}")
    if not code or not state or not state_cookie_token:
        raise ValidationFailedError("Missing OAuth authorization code or state.")

    try:
        _client_id, _client_secret, _default_redirect_uri = settings.require_github_oauth()
        secret = settings.require_jwt_secret()
        crypto = TokenCrypto(settings.github_token_encryption_key)
    except ValueError as exc:
        raise ConfigurationError(str(exc)) from exc

    try:
        payload = jwt.decode(
            state_cookie_token,
            secret,
            algorithms=[settings.jwt_algorithm],
            options={
                "require": [
                    "sub",
                    "jti",
                    "state",
                    "code_challenge",
                    "redirect_to",
                    "exp",
                    "type",
                ]
            },
        )
    except InvalidTokenError as exc:
        raise ValidationFailedError("Invalid or expired GitHub OAuth state.") from exc

    if payload.get("type") != "github_oauth_state":
        raise ValidationFailedError("Invalid GitHub OAuth state token type.")

    try:
        user_id = int(str(payload["sub"]))
    except (TypeError, ValueError) as exc:
        raise ValidationFailedError("Invalid user claim in GitHub OAuth state.") from exc
    if user_id <= 0:
        raise ValidationFailedError("Invalid user claim in GitHub OAuth state.")

    jti = str(payload["jti"]).strip()
    if not jti:
        raise ValidationFailedError("Invalid GitHub OAuth state transaction ID.")

    if not hmac.compare_digest(str(payload["state"]), state):
        raise ValidationFailedError("GitHub OAuth state mismatch.")

    now = datetime.now(UTC)
    with store.transaction():
        tx = store.get_github_oauth_transaction(jti)
        if tx is None:
            raise ValidationFailedError("Invalid or unknown GitHub OAuth transaction.")
        if tx.user_id != user_id:
            raise PermissionDeniedError("GitHub OAuth state user mismatch.")
        if not hmac.compare_digest(tx.state_hash, _hash_oauth_state(state)):
            raise ValidationFailedError("GitHub OAuth state mismatch.")
        if tx.consumed_at is not None:
            logger.warning("Rejected replayed GitHub OAuth transaction jti=%s", jti)
            raise ValidationFailedError("GitHub OAuth transaction has already been consumed.")
        if _ensure_utc(tx.expires_at) <= now:
            raise ValidationFailedError("GitHub OAuth transaction has expired.")
        if not store.mark_github_oauth_transaction_consumed(jti, consumed_at=now):
            logger.warning("Rejected concurrent GitHub OAuth replay jti=%s", jti)
            raise ValidationFailedError("GitHub OAuth transaction has already been consumed.")

    if store.get_user(user_id) is None:
        raise UnauthorizedError("CodeSpace user account no longer exists.")

    if not _PKCE_VERIFIER_RE.match(tx.code_verifier):
        raise ValidationFailedError("Invalid GitHub OAuth PKCE code verifier.")
    expected_challenge = _compute_s256_code_challenge(tx.code_verifier)
    if not hmac.compare_digest(expected_challenge, tx.code_challenge) or not hmac.compare_digest(
        expected_challenge, str(payload["code_challenge"])
    ):
        raise ValidationFailedError("GitHub OAuth PKCE challenge verification failed.")

    safe_redirect = _validate_safe_redirect(tx.redirect_to, settings)

    token_payload = client.exchange_code_for_token(
        code=code,
        redirect_uri=tx.redirect_uri,
        code_verifier=tx.code_verifier,
    )
    account = client.get_authenticated_user(token_payload.access_token)
    encrypted_token = crypto.encrypt(token_payload.access_token)

    with store.transaction():
        connection = store.upsert_github_connection(
            user_id=user_id,
            github_user_id=account.id,
            github_login=account.login,
            access_token_encrypted=encrypted_token,
            scopes=token_payload.scopes,
        )
    return connection, safe_redirect


def get_decrypted_user_token(
    store: WorkspaceStoreProtocol,
    *,
    user_id: int,
    settings: Settings,
) -> tuple[GitHubConnectionDTO, str]:
    """Retrieve and decrypt only the calling user's own GitHub token."""
    connection = store.get_github_connection(user_id)
    if connection is None:
        raise UnauthorizedError("GitHub account is not connected for this user.")
    try:
        crypto = TokenCrypto(settings.github_token_encryption_key)
    except MissingEncryptionKeyError as exc:
        raise ConfigurationError(str(exc)) from exc
    try:
        return connection, crypto.decrypt(connection.access_token_encrypted)
    except TokenDecryptionError as exc:
        raise UnauthorizedError(
            "Stored GitHub credentials could not be decrypted; please reconnect your GitHub account."
        ) from exc


def disconnect_github_account(
    store: WorkspaceStoreProtocol,
    *,
    user_id: int,
) -> bool:
    """Remove local encrypted GitHub credentials for the calling user."""
    with store.transaction():
        return store.delete_github_connection(user_id)
