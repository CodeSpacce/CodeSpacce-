from datetime import UTC, datetime, timedelta
import secrets
from typing import Literal
import uuid

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database.config import Settings
from app.models.auth_session import AuthSession
from app.models.email_verification_otp import EmailVerificationOtp
from app.models.password_reset_token import PasswordResetToken
from app.models.user import User
from app.services.email_service import send_password_reset_email, send_registration_otp_email
from app.services.google_oauth import GoogleUserInfo
from app.services.security import (
    TokenValidationError,
    create_access_token,
    decode_access_token,
    generate_email_otp,
    generate_password_reset_token,
    generate_refresh_token,
    hash_email_otp,
    hash_password,
    hash_password_reset_token,
    hash_refresh_token,
    verify_password,
)

# Pre-computed dummy scrypt hash used to keep failed login timing uniform when
# an email does not exist or belongs to a passwordless Google OAuth account.
_DUMMY_PASSWORD_HASH = hash_password("codespacce-timing-guard-placeholder")


class AuthenticationError(Exception):
    """Raised when authentication credentials or session tokens are invalid."""


class UnverifiedEmailError(Exception):
    """Raised when an OAuth provider identity has an unverified email address."""


class EmailNotVerifiedError(Exception):
    """Raised when an email/password account has not completed OTP email verification."""


class AccountMethodConflictError(Exception):
    """Raised when an action violates the account's mutually exclusive auth_provider."""


class AccountLinkingConflictError(AccountMethodConflictError):
    """Raised when an email is already linked to a different Google subject."""


class AccountAlreadyExistsError(Exception):
    """Raised when registering an already verified email/password account."""


class GoogleAccountNotFoundError(Exception):
    """Raised when Google login is attempted for an unregistered Google user."""


class OtpVerificationError(Exception):
    """Raised when an email OTP code or verification state is invalid."""


class OtpExpiredError(OtpVerificationError):
    """Raised when an email OTP code has expired."""


class OtpRateLimitError(OtpVerificationError):
    """Raised when OTP resend or guess attempts exceed configured limits."""

    def __init__(self, message: str, *, retry_after_seconds: int = 30) -> None:
        super().__init__(message)
        self.retry_after_seconds = retry_after_seconds


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt


def _update_existing_google_user(
    db: Session,
    user: User,
    google_user: GoogleUserInfo,
) -> User:
    changed = False
    if google_user.name and user.name != google_user.name:
        user.name = google_user.name
        changed = True
    if google_user.picture and user.profile_image != google_user.picture:
        user.profile_image = google_user.picture
        changed = True
    if not user.email_verified:
        user.email_verified = True
        changed = True
    if changed:
        db.commit()
        db.refresh(user)
    return user


def authenticate_google_user_with_intent(
    db: Session,
    google_user: GoogleUserInfo,
    *,
    intent: Literal["login", "signup"] = "login",
) -> User:
    """Authenticate or register a Google user strictly according to OAuth intent and auth_provider.

    Never silently links or merges email/password accounts with Google accounts.
    """
    if not google_user.email_verified:
        raise UnverifiedEmailError("Google account email is not verified.")

    normalized_email = google_user.email.strip().lower()
    user_by_google = db.scalar(select(User).where(User.google_id == google_user.sub))
    if user_by_google is not None:
        if user_by_google.auth_provider != "google":
            raise AccountMethodConflictError(
                "This account was created using email and password. Please sign in using your password."
            )
        return _update_existing_google_user(db, user_by_google, google_user)

    existing_by_email = db.scalar(select(User).where(User.email == normalized_email))
    if existing_by_email is not None:
        if existing_by_email.auth_provider == "email" or existing_by_email.google_id is None:
            raise AccountMethodConflictError(
                "This account was created using email and password. Please sign in using your password."
            )
        if existing_by_email.google_id != google_user.sub:
            raise AccountLinkingConflictError(
                "This email is already linked to a different Google account."
            )
        return _update_existing_google_user(db, existing_by_email, google_user)

    if intent == "login":
        raise GoogleAccountNotFoundError(
            "No Google account found for this email. Please sign up with Google first."
        )

    new_user = User(
        name=google_user.name,
        email=normalized_email,
        auth_provider="google",
        email_verified=True,
        password_hash=None,
        profile_image=google_user.picture,
        google_id=google_user.sub,
    )
    db.add(new_user)
    try:
        db.commit()
        db.refresh(new_user)
        return new_user
    except IntegrityError as exc:
        db.rollback()
        concurrent_by_google = db.scalar(
            select(User).where(User.google_id == google_user.sub)
        )
        if concurrent_by_google is not None and concurrent_by_google.auth_provider == "google":
            return _update_existing_google_user(db, concurrent_by_google, google_user)

        concurrent_by_email = db.scalar(
            select(User).where(User.email == normalized_email)
        )
        if concurrent_by_email is not None:
            if concurrent_by_email.auth_provider == "email" or concurrent_by_email.google_id is None:
                raise AccountMethodConflictError(
                    "This account was created using email and password. Please sign in using your password."
                ) from exc
            if concurrent_by_email.google_id != google_user.sub:
                raise AccountLinkingConflictError(
                    "This email is already linked to a different Google account."
                ) from exc
            return _update_existing_google_user(db, concurrent_by_email, google_user)
        raise


def _enforce_otp_rate_limits(
    db: Session,
    *,
    user_id: int,
    now: datetime,
    settings: Settings,
) -> None:
    latest_otp = db.scalar(
        select(EmailVerificationOtp)
        .where(EmailVerificationOtp.user_id == user_id)
        .order_by(EmailVerificationOtp.created_at.desc())
    )
    if latest_otp is not None and latest_otp.created_at is not None:
        elapsed = (now - _ensure_utc(latest_otp.created_at)).total_seconds()
        if elapsed < settings.otp_resend_cooldown_seconds:
            remaining = max(1, int(settings.otp_resend_cooldown_seconds - elapsed + 0.999))
            raise OtpRateLimitError(
                f"Please wait {remaining} seconds before requesting another verification code.",
                retry_after_seconds=remaining,
            )

    window_start = now - timedelta(minutes=settings.otp_resend_window_minutes)
    recent_count = db.scalar(
        select(func.count(EmailVerificationOtp.id)).where(
            EmailVerificationOtp.user_id == user_id,
            EmailVerificationOtp.created_at >= window_start,
        )
    ) or 0
    if recent_count >= settings.otp_max_resends_per_window:
        raise OtpRateLimitError(
            "Too many verification code requests. Please wait a few minutes and try again.",
            retry_after_seconds=settings.otp_resend_cooldown_seconds,
        )


def _issue_and_send_registration_otp(
    db: Session,
    *,
    user: User,
    settings: Settings,
) -> None:
    settings.require_smtp_config()
    now = datetime.now(UTC)

    _enforce_otp_rate_limits(db, user_id=user.id, now=now, settings=settings)

    db.execute(
        update(EmailVerificationOtp)
        .where(
            EmailVerificationOtp.user_id == user.id,
            EmailVerificationOtp.used_at.is_(None),
        )
        .values(used_at=now)
    )

    otp_id = uuid.uuid4()
    raw_code = generate_email_otp(4)
    otp_record = EmailVerificationOtp(
        id=otp_id,
        user_id=user.id,
        otp_hash=hash_email_otp(otp_id, raw_code),
        expires_at=now + timedelta(minutes=settings.otp_expire_minutes),
        max_attempts=settings.otp_max_attempts,
        attempt_count=0,
        created_at=now,
    )
    db.add(otp_record)
    db.flush()

    try:
        send_registration_otp_email(
            to_email=user.email,
            user_name=user.name,
            otp_code=raw_code,
            expires_in_minutes=settings.otp_expire_minutes,
            settings=settings,
        )
    except Exception:
        db.rollback()
        raise

    db.commit()


def register_email_user(
    db: Session,
    *,
    name: str,
    email: str,
    password: str,
    github: str | None = None,
    settings: Settings,
) -> User:
    """Create (or refresh unverified) an email/password account and email an OTP."""
    settings.require_smtp_config()
    normalized_email = email.strip().lower()
    cleaned_name = name.strip()
    cleaned_github = github.strip().lstrip("@") if github and github.strip() else None

    existing = db.scalar(select(User).where(User.email == normalized_email))
    if existing is not None:
        if existing.auth_provider == "google":
            raise AccountMethodConflictError(
                "This account was created using Google. Please continue with Google."
            )
        if existing.email_verified:
            raise AccountAlreadyExistsError(
                "An account with this email address already exists."
            )

        existing.name = cleaned_name
        existing.password_hash = hash_password(password)
        existing.email_verified = False
        if cleaned_github is not None:
            existing.github = cleaned_github
        _issue_and_send_registration_otp(db, user=existing, settings=settings)
        db.refresh(existing)
        return existing

    user = User(
        name=cleaned_name,
        email=normalized_email,
        auth_provider="email",
        email_verified=False,
        password_hash=hash_password(password),
        github=cleaned_github,
        google_id=None,
    )
    db.add(user)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        concurrent = db.scalar(select(User).where(User.email == normalized_email))
        if concurrent is not None and concurrent.auth_provider == "google":
            raise AccountMethodConflictError(
                "This account was created using Google. Please continue with Google."
            ) from exc
        raise AccountAlreadyExistsError(
            "An account with this email address already exists."
        ) from exc

    _issue_and_send_registration_otp(db, user=user, settings=settings)
    db.refresh(user)
    return user


def resend_email_otp(
    db: Session,
    *,
    email: str,
    settings: Settings,
) -> User:
    """Send a fresh registration verification OTP for an unverified email/password user."""
    settings.require_smtp_config()
    normalized_email = email.strip().lower()
    user = db.scalar(select(User).where(User.email == normalized_email))

    if user is None:
        raise OtpVerificationError("No pending registration found for this email.")
    if user.auth_provider == "google":
        raise AccountMethodConflictError(
            "This account was created using Google. Please continue with Google."
        )
    if user.email_verified:
        raise OtpVerificationError("This email address is already verified. Please sign in.")

    _issue_and_send_registration_otp(db, user=user, settings=settings)
    return user


def verify_email_otp(
    db: Session,
    *,
    email: str,
    code: str,
    settings: Settings,
) -> tuple[User, AuthSession, str, str, int]:
    """Verify the registration OTP, mark email_verified=True, and open an authenticated session."""
    normalized_email = email.strip().lower()
    user = db.scalar(select(User).where(User.email == normalized_email))

    if user is None:
        raise OtpVerificationError("Invalid verification request.")
    if user.auth_provider == "google":
        raise AccountMethodConflictError(
            "This account was created using Google. Please continue with Google."
        )
    if user.email_verified:
        raise OtpVerificationError("This email address is already verified. Please sign in.")

    otp_record = db.scalar(
        select(EmailVerificationOtp)
        .where(
            EmailVerificationOtp.user_id == user.id,
            EmailVerificationOtp.used_at.is_(None),
        )
        .order_by(EmailVerificationOtp.created_at.desc())
        .with_for_update()
    )
    if otp_record is None:
        raise OtpVerificationError("No active verification code found. Please request a new OTP.")

    now = datetime.now(UTC)
    if _ensure_utc(otp_record.expires_at) <= now:
        otp_record.used_at = now
        db.commit()
        raise OtpExpiredError("This verification code has expired. Please request a new OTP.")

    if otp_record.attempt_count >= otp_record.max_attempts:
        otp_record.used_at = now
        db.commit()
        raise OtpRateLimitError(
            "Too many invalid verification attempts. Please request a new code.",
            retry_after_seconds=settings.otp_resend_cooldown_seconds,
        )

    expected_hash = hash_email_otp(otp_record.id, code.strip())
    if not secrets.compare_digest(expected_hash, otp_record.otp_hash):
        otp_record.attempt_count += 1
        if otp_record.attempt_count >= otp_record.max_attempts:
            otp_record.used_at = now
            db.commit()
            raise OtpRateLimitError(
                "Too many invalid verification attempts. Please request a new code.",
                retry_after_seconds=settings.otp_resend_cooldown_seconds,
            )
        db.commit()
        remaining_attempts = otp_record.max_attempts - otp_record.attempt_count
        raise OtpVerificationError(
            f"Invalid verification code. {remaining_attempts} attempt(s) remaining."
        )

    # Mark OTP consumed, verify email, and open session atomically
    otp_record.used_at = now
    user.email_verified = True
    session, raw_refresh_token = create_auth_session(
        db,
        user=user,
        settings=settings,
        commit=False,
    )
    try:
        access_token, expires_in = create_access_token(
            user_id=user.id,
            session_id=session.id,
            settings=settings,
        )
    except Exception:
        db.rollback()
        raise

    db.commit()
    db.refresh(user)
    db.refresh(session)
    return user, session, raw_refresh_token, access_token, expires_in


def create_auth_session(
    db: Session,
    *,
    user: User,
    settings: Settings,
    family_id: uuid.UUID | None = None,
    commit: bool = True,
) -> tuple[AuthSession, str]:
    """Create and persist a hashed refresh-token session, returning (session, raw_token)."""
    raw_refresh_token = generate_refresh_token()
    session = AuthSession(
        user_id=user.id,
        family_id=family_id or uuid.uuid4(),
        refresh_token_hash=hash_refresh_token(raw_refresh_token),
        expires_at=datetime.now(UTC) + timedelta(days=settings.refresh_token_expire_days),
    )
    db.add(session)
    if commit:
        db.commit()
        db.refresh(session)
    else:
        db.flush()
    return session, raw_refresh_token


def authenticate_with_password(
    db: Session,
    *,
    email: str,
    password: str,
) -> User:
    """Authenticate an email/password account strictly enforcing auth_provider and verification."""
    normalized_email = email.strip().lower()
    user = db.scalar(select(User).where(User.email == normalized_email))
    if user is None or user.auth_provider != "email" or not user.password_hash:
        verify_password(password, _DUMMY_PASSWORD_HASH)
        raise AuthenticationError("Invalid email or password.")

    if not verify_password(password, user.password_hash):
        raise AuthenticationError("Invalid email or password.")

    if not user.email_verified:
        raise EmailNotVerifiedError(
            "Please verify your email address before signing in."
        )

    return user


def issue_password_login_session(
    db: Session,
    *,
    user: User,
    settings: Settings,
) -> tuple[AuthSession, str, str, int]:
    """Create an AuthSession and JWT access token in a single transaction."""
    session, raw_refresh_token = create_auth_session(
        db,
        user=user,
        settings=settings,
        commit=False,
    )
    try:
        access_token, expires_in = create_access_token(
            user_id=user.id,
            session_id=session.id,
            settings=settings,
        )
    except Exception:
        db.rollback()
        raise

    db.commit()
    db.refresh(session)
    return session, raw_refresh_token, access_token, expires_in


def revoke_session_family(
    db: Session,
    *,
    family_id: uuid.UUID,
    revoked_at: datetime | None = None,
) -> None:
    """Revoke all active refresh sessions belonging to the given token family."""
    timestamp = revoked_at or datetime.now(UTC)
    db.execute(
        update(AuthSession)
        .where(
            AuthSession.family_id == family_id,
            AuthSession.revoked_at.is_(None),
        )
        .values(revoked_at=timestamp)
    )
    db.commit()


def rotate_refresh_session(
    db: Session,
    *,
    raw_refresh_token: str,
    settings: Settings,
) -> tuple[User, AuthSession, str, str, int]:
    """Validate and rotate a refresh token, issuing a new session and access token."""
    token_hash = hash_refresh_token(raw_refresh_token)
    session = db.scalar(
        select(AuthSession)
        .where(AuthSession.refresh_token_hash == token_hash)
        .with_for_update()
    )
    if session is None:
        raise AuthenticationError("Invalid refresh token.")

    now = datetime.now(UTC)
    if session.revoked_at is not None:
        revoke_session_family(db, family_id=session.family_id, revoked_at=now)
        raise AuthenticationError("Refresh token reuse detected; session revoked.")

    if _ensure_utc(session.expires_at) <= now:
        session.revoked_at = now
        db.commit()
        raise AuthenticationError("Refresh token has expired.")

    user = db.get(User, session.user_id)
    if user is None:
        revoke_session_family(db, family_id=session.family_id, revoked_at=now)
        raise AuthenticationError("User account no longer exists.")

    session.revoked_at = now
    new_session, new_raw_refresh_token = create_auth_session(
        db,
        user=user,
        settings=settings,
        family_id=session.family_id,
        commit=False,
    )
    access_token, expires_in = create_access_token(
        user_id=user.id,
        session_id=new_session.id,
        settings=settings,
    )
    db.commit()
    db.refresh(new_session)

    return user, new_session, new_raw_refresh_token, access_token, expires_in


def logout_by_refresh_token(db: Session, *, raw_refresh_token: str | None) -> None:
    """Revoke the refresh-token family associated with the supplied cookie token."""
    if not raw_refresh_token:
        return

    token_hash = hash_refresh_token(raw_refresh_token)
    session = db.scalar(
        select(AuthSession).where(AuthSession.refresh_token_hash == token_hash)
    )
    if session is not None:
        revoke_session_family(db, family_id=session.family_id)


def get_authenticated_user(
    db: Session,
    *,
    access_token: str,
    settings: Settings,
) -> User:
    """Validate a JWT access token and return the corresponding active User."""
    try:
        payload = decode_access_token(access_token, settings)
    except TokenValidationError as exc:
        raise AuthenticationError("Invalid or expired access token.") from exc

    try:
        user_id = int(payload["sub"])
        session_id = uuid.UUID(str(payload["sid"]))
    except (KeyError, ValueError) as exc:
        raise AuthenticationError("Invalid or expired access token.") from exc

    session = db.get(AuthSession, session_id)
    now = datetime.now(UTC)
    if (
        session is None
        or session.user_id != user_id
        or session.revoked_at is not None
        or _ensure_utc(session.expires_at) <= now
    ):
        raise AuthenticationError("Session is inactive or has been revoked.")

    user = db.get(User, user_id)
    if user is None:
        raise AuthenticationError("User not found.")

    return user


def request_password_reset(
    db: Session,
    *,
    email: str,
    settings: Settings,
) -> None:
    """Issue a single-use reset token only for verified email/password accounts."""
    settings.require_smtp_config()
    normalized_email = email.strip().lower()
    user = db.scalar(select(User).where(User.email == normalized_email))
    # Never send password reset emails for unknown, unverified, or Google OAuth accounts.
    if user is None or user.auth_provider != "email" or not user.email_verified:
        return

    now = datetime.now(UTC)
    db.execute(
        update(PasswordResetToken)
        .where(
            PasswordResetToken.user_id == user.id,
            PasswordResetToken.used_at.is_(None),
        )
        .values(used_at=now)
    )

    raw_token = generate_password_reset_token()
    reset_record = PasswordResetToken(
        user_id=user.id,
        token_hash=hash_password_reset_token(raw_token),
        expires_at=now + timedelta(minutes=settings.password_reset_expire_minutes),
    )
    db.add(reset_record)
    db.flush()

    reset_url = settings.build_password_reset_url(raw_token)
    try:
        send_password_reset_email(
            to_email=user.email,
            user_name=user.name,
            reset_url=reset_url,
            expires_in_minutes=settings.password_reset_expire_minutes,
            settings=settings,
        )
    except Exception:
        db.rollback()
        raise

    db.commit()


def reset_password_with_token(
    db: Session,
    *,
    raw_token: str,
    new_password: str,
) -> None:
    """Validate a single-use reset token, enforce email provider, update hash, and revoke sessions."""
    token_hash = hash_password_reset_token(raw_token.strip())
    reset_record = db.scalar(
        select(PasswordResetToken)
        .where(PasswordResetToken.token_hash == token_hash)
        .with_for_update()
    )
    now = datetime.now(UTC)
    if (
        reset_record is None
        or reset_record.used_at is not None
        or _ensure_utc(reset_record.expires_at) <= now
    ):
        raise AuthenticationError("Invalid or expired password reset token.")

    user = db.get(User, reset_record.user_id)
    if user is None or user.auth_provider != "email" or not user.email_verified:
        raise AuthenticationError("Invalid or expired password reset token.")

    user.password_hash = hash_password(new_password)
    db.execute(
        update(PasswordResetToken)
        .where(
            PasswordResetToken.user_id == user.id,
            PasswordResetToken.used_at.is_(None),
        )
        .values(used_at=now)
    )
    db.execute(
        update(AuthSession)
        .where(
            AuthSession.user_id == user.id,
            AuthSession.revoked_at.is_(None),
        )
        .values(revoked_at=now)
    )
    db.commit()


def update_user_profile(
    db: Session,
    *,
    user: User,
    name: str | None = None,
    profile_image: str | None = None,
    github: str | None = None,
    fields_set: set[str] | frozenset[str] = frozenset(),
) -> User:
    """Persist validated profile updates for the authenticated user."""
    changed = False

    if "name" in fields_set and name is not None and user.name != name:
        user.name = name
        changed = True

    if "profile_image" in fields_set and user.profile_image != profile_image:
        user.profile_image = profile_image
        changed = True

    if "github" in fields_set and user.github != github:
        user.github = github
        changed = True

    if changed:
        db.commit()
        db.refresh(user)

    return user
