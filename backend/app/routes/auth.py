import hashlib
import secrets
from typing import Annotated, Literal
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import RedirectResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.database import Settings, get_db, get_settings
from app.models.user import User
from app.schemas.auth import (
    ForgotPasswordRequest,
    ForgotPasswordResponse,
    LoginRequest,
    LogoutResponse,
    ProfileUpdateRequest,
    RegisterRequest,
    RegisterResponse,
    ResendOtpRequest,
    ResendOtpResponse,
    ResetPasswordRequest,
    ResetPasswordResponse,
    TokenResponse,
    UserResponse,
    VerifyOtpRequest,
)
from app.services.auth_service import (
    AccountAlreadyExistsError,
    AccountMethodConflictError,
    AuthenticationError,
    EmailNotVerifiedError,
    GoogleAccountNotFoundError,
    OtpExpiredError,
    OtpRateLimitError,
    OtpVerificationError,
    UnverifiedEmailError,
    authenticate_google_user_with_intent,
    authenticate_with_password,
    create_auth_session,
    get_authenticated_user,
    issue_password_login_session,
    logout_by_refresh_token,
    register_email_user,
    request_password_reset,
    resend_email_otp,
    update_user_profile,
    reset_password_with_token,
    rotate_refresh_session,
    verify_email_otp,
)
from app.services.email_service import EmailDeliveryError
from app.services.rate_limiter import AUTH_RATE_LIMITER, extract_client_ip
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


def _handle_oauth_callback_error(
    request: Request,
    *,
    status_code: int,
    detail: str,
    oauth_error_code: str,
    intent: Literal["login", "signup"] = "login",
    settings: Settings,
) -> RedirectResponse:
    accept_header = request.headers.get("accept", "").lower()
    if "text/html" in accept_header:
        target_path = "/register" if intent == "signup" else "/login"
        redirect_url = f"{settings.frontend_url.rstrip('/')}{target_path}?oauth_error={oauth_error_code}"
        response = RedirectResponse(url=redirect_url, status_code=status.HTTP_302_FOUND)
        _clear_oauth_state_cookie(response, settings=settings)
        return response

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
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
    intent: Literal["login", "signup"] = Query(default="login"),
) -> RedirectResponse:
    """Initiate Google OAuth 2.0 / OIDC flow with explicit signed intent and PKCE."""
    parsed_redirect = urlparse(settings.google_redirect_uri)
    redirect_host = (parsed_redirect.hostname or "").lower()
    request_host = (request.url.hostname or "").lower()
    loopback_hosts = {"localhost", "127.0.0.1"}
    if (
        request_host in loopback_hosts
        and redirect_host in loopback_hosts
        and request_host != redirect_host
        and parsed_redirect.netloc
    ):
        canonical_url = (
            f"{parsed_redirect.scheme}://{parsed_redirect.netloc}"
            f"{request.url.path}?intent={intent}"
        )
        return RedirectResponse(url=canonical_url, status_code=status.HTTP_307_TEMPORARY_REDIRECT)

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
            intent=intent,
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
    """Validate Google OAuth callback, enforce intent/provider isolation, and issue session."""
    if error:
        return _handle_oauth_callback_error(
            request,
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Google authentication was cancelled or denied.",
            oauth_error_code="google_cancelled",
            settings=settings,
        )

    if not code or not state:
        return _handle_oauth_callback_error(
            request,
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Missing OAuth authorization code or state.",
            oauth_error_code="oauth_failed",
            settings=settings,
        )

    state_cookie = request.cookies.get(settings.oauth_state_cookie_name)
    if not state_cookie:
        return _handle_oauth_callback_error(
            request,
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Missing OAuth state cookie.",
            oauth_error_code="oauth_failed",
            settings=settings,
        )

    try:
        state_payload = decode_oauth_state_token(state_cookie, settings)
    except ValueError as exc:
        return _handle_oauth_callback_error(
            request,
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
            oauth_error_code="oauth_failed",
            settings=settings,
        )
    except TokenValidationError as exc:
        return _handle_oauth_callback_error(
            request,
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
            oauth_error_code="oauth_failed",
            settings=settings,
        )

    intent: Literal["login", "signup"] = state_payload["intent"]

    if not secrets.compare_digest(str(state_payload["state"]), state):
        return _handle_oauth_callback_error(
            request,
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid OAuth state parameter.",
            oauth_error_code="oauth_failed",
            intent=intent,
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
        return _handle_oauth_callback_error(
            request,
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
            oauth_error_code="oauth_failed",
            intent=intent,
            settings=settings,
        )
    except GoogleUnverifiedEmailError as exc:
        return _handle_oauth_callback_error(
            request,
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
            oauth_error_code="unverified_email",
            intent=intent,
            settings=settings,
        )
    except GoogleOAuthError as exc:
        return _handle_oauth_callback_error(
            request,
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
            oauth_error_code="oauth_failed",
            intent=intent,
            settings=settings,
        )

    try:
        user = authenticate_google_user_with_intent(
            db,
            google_user,
            intent=intent,
        )
    except UnverifiedEmailError as exc:
        return _handle_oauth_callback_error(
            request,
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
            oauth_error_code="unverified_email",
            intent=intent,
            settings=settings,
        )
    except AccountMethodConflictError as exc:
        return _handle_oauth_callback_error(
            request,
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
            oauth_error_code="use_password",
            intent=intent,
            settings=settings,
        )
    except GoogleAccountNotFoundError as exc:
        return _handle_oauth_callback_error(
            request,
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
            oauth_error_code="account_not_found",
            intent=intent,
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


def _enforce_auth_rate_limit(
    request: Request,
    *,
    scope: str,
    identifier: str | None,
    ip_limit: int,
    account_limit: int,
    settings: Settings,
    check_ip: bool = True,
) -> None:
    window = settings.auth_rate_limit_window_seconds
    if check_ip:
        client_ip = extract_client_ip(
            request,
            trust_proxy_headers=settings.trust_proxy_headers,
        )
        AUTH_RATE_LIMITER.check_rate_limit(
            f"auth:{scope}:ip:{client_ip}",
            max_requests=ip_limit,
            window_seconds=window,
        )
    if identifier is not None:
        normalized = identifier.strip().lower()
        if normalized:
            AUTH_RATE_LIMITER.check_rate_limit(
                f"auth:{scope}:acct:{normalized}",
                max_requests=account_limit,
                window_seconds=window,
            )


def _enforce_register_ip_limit(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
) -> None:
    _enforce_auth_rate_limit(
        request,
        scope="register",
        identifier=None,
        ip_limit=settings.auth_register_max_attempts_per_ip,
        account_limit=settings.auth_register_max_attempts_per_account,
        settings=settings,
    )


def _enforce_login_ip_limit(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
) -> None:
    _enforce_auth_rate_limit(
        request,
        scope="login",
        identifier=None,
        ip_limit=settings.auth_login_max_attempts_per_ip,
        account_limit=settings.auth_login_max_attempts_per_account,
        settings=settings,
    )


def _enforce_reset_ip_limit(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
) -> None:
    _enforce_auth_rate_limit(
        request,
        scope="password_reset",
        identifier=None,
        ip_limit=settings.auth_password_reset_max_attempts_per_ip,
        account_limit=settings.auth_password_reset_max_attempts_per_account,
        settings=settings,
    )


@router.post(
    "/register",
    response_model=RegisterResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(_enforce_register_ip_limit)],
)
def register_account(
    payload: RegisterRequest,
    request: Request,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> RegisterResponse:
    """Register an unverified email/password user and dispatch an email verification OTP."""
    _enforce_auth_rate_limit(
        request,
        scope="register",
        identifier=payload.email,
        ip_limit=settings.auth_register_max_attempts_per_ip,
        account_limit=settings.auth_register_max_attempts_per_account,
        settings=settings,
        check_ip=False,
    )
    try:
        user = register_email_user(
            db,
            name=payload.name,
            email=payload.email,
            password=payload.password,
            github=payload.github,
            settings=settings,
        )
    except AccountMethodConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except AccountAlreadyExistsError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except OtpRateLimitError as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=str(exc),
            headers={"Retry-After": str(exc.retry_after_seconds)},
        ) from exc
    except (ValueError, EmailDeliveryError) as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    return RegisterResponse(
        email=user.email,
        requires_otp=True,
        expires_in_seconds=settings.otp_expire_minutes * 60,
        resend_cooldown_seconds=settings.otp_resend_cooldown_seconds,
        message=f"Verification code sent to {user.email}.",
    )


@router.post("/verify-otp", response_model=TokenResponse)
def verify_otp_code(
    request: Request,
    payload: VerifyOtpRequest,
    response: Response,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> TokenResponse:
    """Verify the email registration OTP, activate the user, and establish a session."""
    _enforce_auth_rate_limit(
        request,
        scope="verify_otp",
        identifier=payload.email,
        ip_limit=settings.auth_login_max_attempts_per_ip,
        account_limit=settings.auth_login_max_attempts_per_account,
        settings=settings,
    )
    try:
        user, _session, refresh_token, access_token, expires_in = verify_email_otp(
            db,
            email=payload.email,
            code=payload.code,
            settings=settings,
        )
    except AccountMethodConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except OtpExpiredError as exc:
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail=str(exc),
        ) from exc
    except OtpRateLimitError as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=str(exc),
            headers={"Retry-After": str(exc.retry_after_seconds)},
        ) from exc
    except OtpVerificationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    _set_refresh_cookie(response, refresh_token=refresh_token, settings=settings)
    return TokenResponse(
        access_token=access_token,
        expires_in=expires_in,
        user=UserResponse.model_validate(user),
    )


@router.post("/resend-otp", response_model=ResendOtpResponse)
def resend_otp_code(
    request: Request,
    payload: ResendOtpRequest,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> ResendOtpResponse:
    """Resend an email verification OTP subject to cooldown and rate limits."""
    _enforce_auth_rate_limit(
        request,
        scope="resend_otp",
        identifier=payload.email,
        ip_limit=settings.auth_password_reset_max_attempts_per_ip,
        account_limit=settings.auth_password_reset_max_attempts_per_account,
        settings=settings,
    )
    try:
        user = resend_email_otp(
            db,
            email=payload.email,
            settings=settings,
        )
    except AccountMethodConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except OtpRateLimitError as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=str(exc),
            headers={"Retry-After": str(exc.retry_after_seconds)},
        ) from exc
    except OtpVerificationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except (ValueError, EmailDeliveryError) as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    return ResendOtpResponse(
        sent=True,
        cooldown_seconds=settings.otp_resend_cooldown_seconds,
        message=f"Verification code resent to {user.email}.",
    )


@router.post(
    "/login",
    response_model=TokenResponse,
    dependencies=[Depends(_enforce_login_ip_limit)],
)
def login_with_password(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> TokenResponse:
    """Authenticate an email/password account, rejecting Google-only and unverified users."""
    _enforce_auth_rate_limit(
        request,
        scope="login",
        identifier=payload.email,
        ip_limit=settings.auth_login_max_attempts_per_ip,
        account_limit=settings.auth_login_max_attempts_per_account,
        settings=settings,
        check_ip=False,
    )
    try:
        user = authenticate_with_password(
            db,
            email=payload.email,
            password=payload.password,
        )
        _session, refresh_token, access_token, expires_in = issue_password_login_session(
            db,
            user=user,
            settings=settings,
        )
    except EmailNotVerifiedError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from exc
    except AuthenticationError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    _set_refresh_cookie(response, refresh_token=refresh_token, settings=settings)
    return TokenResponse(
        access_token=access_token,
        expires_in=expires_in,
        user=UserResponse.model_validate(user),
    )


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


@router.patch("/me", response_model=UserResponse)
def update_current_user(
    payload: ProfileUpdateRequest,
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
) -> UserResponse:
    """Update and persist the authenticated user's profile metadata."""
    updated = update_user_profile(
        db,
        user=current_user,
        name=payload.name,
        profile_image=payload.profile_image,
        github=payload.github,
        fields_set=payload.model_fields_set,
    )
    return UserResponse.model_validate(updated)


@router.post(
    "/forgot-password",
    response_model=ForgotPasswordResponse,
    dependencies=[Depends(_enforce_reset_ip_limit)],
)
def forgot_password(
    payload: ForgotPasswordRequest,
    request: Request,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> ForgotPasswordResponse:
    """Send password reset instructions only for verified email/password accounts."""
    _enforce_auth_rate_limit(
        request,
        scope="forgot_password",
        identifier=payload.email,
        ip_limit=settings.auth_password_reset_max_attempts_per_ip,
        account_limit=settings.auth_password_reset_max_attempts_per_account,
        settings=settings,
        check_ip=False,
    )
    try:
        request_password_reset(db, email=payload.email, settings=settings)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except EmailDeliveryError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    return ForgotPasswordResponse(
        message="If an account with that email exists, password reset instructions have been sent."
    )


@router.post(
    "/reset-password",
    response_model=ResetPasswordResponse,
    dependencies=[Depends(_enforce_reset_ip_limit)],
)
def reset_password(
    payload: ResetPasswordRequest,
    request: Request,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> ResetPasswordResponse:
    """Validate a single-use reset token and update an email/password account's password."""
    token_key = hashlib.sha256(payload.token.strip().encode("utf-8")).hexdigest()[:16]
    _enforce_auth_rate_limit(
        request,
        scope="reset_password",
        identifier=token_key,
        ip_limit=settings.auth_password_reset_max_attempts_per_ip,
        account_limit=settings.auth_password_reset_max_attempts_per_account,
        settings=settings,
        check_ip=False,
    )
    try:
        reset_password_with_token(
            db,
            raw_token=payload.token,
            new_password=payload.new_password,
        )
    except AuthenticationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    return ResetPasswordResponse(message="Password has been reset successfully.")
