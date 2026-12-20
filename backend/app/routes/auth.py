import secrets
from typing import Annotated
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import RedirectResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.database import Settings, get_db, get_settings
from app.models.user import User
from app.schemas.auth import LogoutResponse, TokenResponse, UserResponse
from app.services.auth_service import (
    AccountLinkingConflictError,
    AuthenticationError,
    UnverifiedEmailError,
    create_auth_session,
    get_authenticated_user,
    get_or_create_google_user,
    logout_by_refresh_token,
    rotate_refresh_session,
)
from app.services.google_oauth import (
    GoogleOAuthError,
    GoogleUnverifiedEmailError,
    authenticate_google_callback,
    build_google_authorization_url,
)
from app.services.security import (
    TokenValidationError,
    create_oauth_state_token,
    decode_oauth_state_token,
    generate_pkce_pair,
)

router = APIRouter(prefix="/auth", tags=["auth"])
bearer_scheme = HTTPBearer(auto_error=False)


def _set_refresh_cookie(
    response: Response,
    *,
    refresh_token: str,
    settings: Settings,
) -> None:
    response.set_cookie(
        key=settings.refresh_cookie_name,
        value=refresh_token,
        max_age=settings.refresh_token_expire_days * 24 * 60 * 60,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        domain=settings.cookie_domain,
        path="/auth",
    )


def _clear_refresh_cookie(response: Response, *, settings: Settings) -> None:
    response.delete_cookie(
        key=settings.refresh_cookie_name,
        domain=settings.cookie_domain,
        path="/auth",
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
    )


def _set_oauth_state_cookie(
    response: Response,
    *,
    state_token: str,
    settings: Settings,
) -> None:
    response.set_cookie(
        key=settings.oauth_state_cookie_name,
        value=state_token,
        max_age=settings.oauth_state_expire_minutes * 60,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        domain=settings.cookie_domain,
        path="/auth/google",
    )


def _clear_oauth_state_cookie(response: Response, *, settings: Settings) -> None:
    response.delete_cookie(
        key=settings.oauth_state_cookie_name,
        domain=settings.cookie_domain,
        path="/auth/google",
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
    )


def _raise_oauth_callback_error(
    *,
    status_code: int,
    detail: str,
    settings: Settings,
) -> None:
    temp = Response()
    _clear_oauth_state_cookie(temp, settings=settings)
    raise HTTPException(
        status_code=status_code,
        detail=detail,
        headers={"Set-Cookie": temp.headers["set-cookie"]},
    )


def _extract_origin(header_value: str) -> str | None:
    parsed = urlparse(header_value.strip())
    scheme = parsed.scheme.lower()
    if scheme not in ("http", "https") or not parsed.netloc:
        return None
    if parsed.username is not None or parsed.password is not None:
        return None
    return f"{scheme}://{parsed.netloc.lower()}"


def _verify_csrf_origin(request: Request, settings: Settings) -> None:
    allowed_origins = {origin.lower() for origin in settings.cors_origins}

    origin_header = request.headers.get("origin")
    if origin_header is not None:
        parsed_origin = _extract_origin(origin_header)
        if parsed_origin is None or parsed_origin not in allowed_origins:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Cross-origin request rejected.",
            )
        return

    referer_header = request.headers.get("referer")
    if referer_header is not None:
        parsed_referer = _extract_origin(referer_header)
        if parsed_referer is None or parsed_referer not in allowed_origins:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Cross-origin request rejected.",
            )
        return

    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Missing Origin or Referer header.",
    )


def get_current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> User:
    """FastAPI dependency that authenticates the caller via Bearer JWT."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not authenticated.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        return get_authenticated_user(
            db,
            access_token=credentials.credentials,
            settings=settings,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except AuthenticationError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc


@router.get("/google/login")
def google_login(
    settings: Annotated[Settings, Depends(get_settings)],
) -> RedirectResponse:
    """Initiate Google OAuth 2.0 / OIDC login and redirect to Google consent."""
    state = secrets.token_urlsafe(32)
    nonce = secrets.token_urlsafe(32)
    code_verifier, code_challenge = generate_pkce_pair()

    try:
        auth_url = build_google_authorization_url(
            settings=settings,
            state=state,
            nonce=nonce,
            code_challenge=code_challenge,
        )
        state_token = create_oauth_state_token(
            state=state,
            nonce=nonce,
            code_verifier=code_verifier,
            settings=settings,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    response = RedirectResponse(url=auth_url, status_code=status.HTTP_302_FOUND)
    _set_oauth_state_cookie(response, state_token=state_token, settings=settings)
    return response


@router.get("/google/callback")
def google_callback(
    request: Request,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
    code: str | None = Query(default=None),
    state: str | None = Query(default=None),
    error: str | None = Query(default=None),
) -> RedirectResponse:
    """Validate Google OAuth callback, create/link user, and set refresh cookie."""
    if error:
        _raise_oauth_callback_error(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Google authentication was cancelled or denied.",
            settings=settings,
        )

    if not code or not state:
        _raise_oauth_callback_error(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Missing OAuth authorization code or state.",
            settings=settings,
        )

    state_cookie = request.cookies.get(settings.oauth_state_cookie_name)
    if not state_cookie:
        _raise_oauth_callback_error(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Missing OAuth state cookie.",
            settings=settings,
        )

    try:
        state_payload = decode_oauth_state_token(state_cookie, settings)
    except ValueError as exc:
        _raise_oauth_callback_error(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
            settings=settings,
        )
    except TokenValidationError as exc:
        _raise_oauth_callback_error(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
            settings=settings,
        )

    if not secrets.compare_digest(str(state_payload["state"]), state):
        _raise_oauth_callback_error(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid OAuth state parameter.",
            settings=settings,
        )

    try:
        google_user = authenticate_google_callback(
            code=code,
            code_verifier=str(state_payload["code_verifier"]),
            expected_nonce=str(state_payload["nonce"]),
            settings=settings,
        )
    except ValueError as exc:
        _raise_oauth_callback_error(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
            settings=settings,
        )
    except GoogleUnverifiedEmailError as exc:
        _raise_oauth_callback_error(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
            settings=settings,
        )
    except GoogleOAuthError as exc:
        _raise_oauth_callback_error(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
            settings=settings,
        )

    try:
        user = get_or_create_google_user(db, google_user)
    except UnverifiedEmailError as exc:
        _raise_oauth_callback_error(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
            settings=settings,
        )
    except AccountLinkingConflictError as exc:
        _raise_oauth_callback_error(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
            settings=settings,
        )

    _session, refresh_token = create_auth_session(db, user=user, settings=settings)

    response = RedirectResponse(
        url=settings.frontend_auth_redirect_url,
        status_code=status.HTTP_302_FOUND,
    )
    _clear_oauth_state_cookie(response, settings=settings)
    _set_refresh_cookie(response, refresh_token=refresh_token, settings=settings)
    return response


@router.post("/refresh", response_model=TokenResponse)
def refresh_access_token(
    request: Request,
    response: Response,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> TokenResponse:
    """Rotate refresh cookie and issue a fresh short-lived access token."""
    _verify_csrf_origin(request, settings)

    raw_refresh_token = request.cookies.get(settings.refresh_cookie_name)
    if not raw_refresh_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing refresh token.",
        )

    try:
        user, _new_session, new_refresh_token, access_token, expires_in = (
            rotate_refresh_session(
                db,
                raw_refresh_token=raw_refresh_token,
                settings=settings,
            )
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except AuthenticationError as exc:
        _clear_refresh_cookie(response, settings=settings)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
            headers={"Set-Cookie": response.headers.get("set-cookie", "")},
        ) from exc

    _set_refresh_cookie(response, refresh_token=new_refresh_token, settings=settings)
    return TokenResponse(
        access_token=access_token,
        expires_in=expires_in,
        user=UserResponse.model_validate(user),
    )


@router.post("/logout", response_model=LogoutResponse)
def logout(
    request: Request,
    response: Response,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> LogoutResponse:
    """Revoke the active refresh session family and clear the refresh cookie."""
    _verify_csrf_origin(request, settings)

    raw_refresh_token = request.cookies.get(settings.refresh_cookie_name)
    logout_by_refresh_token(db, raw_refresh_token=raw_refresh_token)
    _clear_refresh_cookie(response, settings=settings)
    return LogoutResponse(message="Logged out successfully.")


@router.get("/me", response_model=UserResponse)
def read_current_user(
    current_user: Annotated[User, Depends(get_current_user)],
) -> UserResponse:
    """Return the authenticated user's profile."""
    return UserResponse.model_validate(current_user)
