from dataclasses import dataclass
import secrets
from typing import Any
from urllib.parse import urlencode

import httpx
import jwt
from jwt import InvalidTokenError, PyJWKClient, PyJWKClientError

from app.database.config import Settings

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs"
GOOGLE_ISSUERS = ("https://accounts.google.com", "accounts.google.com")

_jwks_client = PyJWKClient(GOOGLE_JWKS_URL, cache_keys=True, timeout=10)


class GoogleOAuthError(Exception):
    """Raised when Google OAuth token exchange or OIDC validation fails."""


class GoogleUnverifiedEmailError(GoogleOAuthError):
    """Raised when a Google OIDC token reports an unverified email address."""


@dataclass(frozen=True)
class GoogleUserInfo:
    """Verified identity claims extracted from a Google OIDC ID token."""

    sub: str
    email: str
    email_verified: bool
    name: str
    picture: str | None = None


def build_google_authorization_url(
    *,
    settings: Settings,
    state: str,
    nonce: str,
    code_challenge: str,
) -> str:
    """Construct the Google OAuth 2.0 / OIDC authorization redirect URL."""
    client_id, _client_secret, redirect_uri = settings.require_google_oauth_config()
    params = {
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": "openid email profile",
        "state": state,
        "nonce": nonce,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
        "prompt": "select_account",
    }
    return f"{GOOGLE_AUTH_URL}?{urlencode(params)}"


def exchange_code_for_tokens(
    *,
    code: str,
    code_verifier: str,
    settings: Settings,
) -> dict[str, Any]:
    """Exchange a Google authorization code for OAuth/OIDC tokens."""
    client_id, client_secret, redirect_uri = settings.require_google_oauth_config()
    payload = {
        "code": code,
        "client_id": client_id,
        "client_secret": client_secret,
        "redirect_uri": redirect_uri,
        "grant_type": "authorization_code",
        "code_verifier": code_verifier,
    }
    try:
        with httpx.Client(timeout=10.0) as client:
            response = client.post(GOOGLE_TOKEN_URL, data=payload)
    except httpx.HTTPError as exc:
        raise GoogleOAuthError("Failed to contact Google token endpoint.") from exc

    if response.status_code != 200:
        raise GoogleOAuthError("Google authorization code exchange failed.")

    try:
        token_data = response.json()
    except ValueError as exc:
        raise GoogleOAuthError("Google token endpoint returned invalid JSON.") from exc

    if not isinstance(token_data, dict) or not token_data.get("id_token"):
        raise GoogleOAuthError("Google token response did not include an id_token.")

    return token_data


def get_google_signing_key(id_token: str) -> Any:
    """Resolve the RSA public key matching the Google ID token's kid header."""
    try:
        return _jwks_client.get_signing_key_from_jwt(id_token).key
    except PyJWKClientError as exc:
        raise GoogleOAuthError("Unable to verify Google ID token signing key.") from exc


def verify_google_id_token(
    *,
    id_token: str,
    expected_nonce: str,
    settings: Settings,
) -> GoogleUserInfo:
    """Validate a Google OIDC ID token and return verified user claims."""
    client_id, _client_secret, _redirect_uri = settings.require_google_oauth_config()
    signing_key = get_google_signing_key(id_token)

    try:
        claims = jwt.decode(
            id_token,
            signing_key,
            algorithms=["RS256"],
            audience=client_id,
            issuer=list(GOOGLE_ISSUERS),
            leeway=60,
            options={"require": ["sub", "email", "exp", "iat", "iss", "aud"]},
        )
    except InvalidTokenError as exc:
        raise GoogleOAuthError("Invalid or expired Google ID token.") from exc

    token_nonce = claims.get("nonce")
    if not isinstance(token_nonce, str) or not secrets.compare_digest(
        token_nonce, expected_nonce
    ):
        raise GoogleOAuthError("Invalid OIDC nonce in Google ID token.")

    email_verified = claims.get("email_verified") is True
    if not email_verified:
        raise GoogleUnverifiedEmailError("Google account email is not verified.")

    sub = str(claims.get("sub", "")).strip()
    email = str(claims.get("email", "")).strip().lower()
    if not sub or not email:
        raise GoogleOAuthError("Google ID token is missing required identity claims.")

    raw_name = claims.get("name")
    name = str(raw_name).strip() if raw_name else email.split("@", 1)[0]
    picture = claims.get("picture")

    return GoogleUserInfo(
        sub=sub,
        email=email,
        email_verified=email_verified,
        name=name,
        picture=str(picture) if picture else None,
    )


def authenticate_google_callback(
    *,
    code: str,
    code_verifier: str,
    expected_nonce: str,
    settings: Settings,
) -> GoogleUserInfo:
    """Exchange Google callback code and validate the returned OIDC ID token."""
    token_data = exchange_code_for_tokens(
        code=code,
        code_verifier=code_verifier,
        settings=settings,
    )
    return verify_google_id_token(
        id_token=str(token_data["id_token"]),
        expected_nonce=expected_nonce,
        settings=settings,
    )
