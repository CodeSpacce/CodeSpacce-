from datetime import UTC, datetime, timedelta
import uuid

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database.config import Settings
from app.models.auth_session import AuthSession
from app.models.user import User
from app.services.google_oauth import GoogleUserInfo
from app.services.security import (
    TokenValidationError,
    create_access_token,
    decode_access_token,
    generate_refresh_token,
    hash_refresh_token,
)


class AuthenticationError(Exception):
    """Raised when authentication credentials or session tokens are invalid."""


class UnverifiedEmailError(Exception):
    """Raised when an OAuth provider identity has an unverified email address."""


class AccountLinkingConflictError(Exception):
    """Raised when an email is already linked to a different Google subject."""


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
    if changed:
        db.commit()
        db.refresh(user)
    return user


def _link_user_by_verified_email(
    db: Session,
    existing_by_email: User,
    google_user: GoogleUserInfo,
) -> User:
    if (
        existing_by_email.google_id is not None
        and existing_by_email.google_id != google_user.sub
    ):
        raise AccountLinkingConflictError(
            "This email is already linked to a different Google account."
        )
    existing_by_email.google_id = google_user.sub
    if not existing_by_email.profile_image and google_user.picture:
        existing_by_email.profile_image = google_user.picture
    if not existing_by_email.name and google_user.name:
        existing_by_email.name = google_user.name
    db.commit()
    db.refresh(existing_by_email)
    return existing_by_email


def get_or_create_google_user(db: Session, google_user: GoogleUserInfo) -> User:
    """Find, safely link, or create a user from a verified Google OIDC identity."""
    if not google_user.email_verified:
        raise UnverifiedEmailError("Google account email is not verified.")

    user = db.scalar(select(User).where(User.google_id == google_user.sub))
    if user is not None:
        return _update_existing_google_user(db, user, google_user)

    existing_by_email = db.scalar(select(User).where(User.email == google_user.email))
    if existing_by_email is not None:
        try:
            return _link_user_by_verified_email(db, existing_by_email, google_user)
        except IntegrityError:
            db.rollback()
            concurrent_user = db.scalar(
                select(User).where(User.google_id == google_user.sub)
            )
            if concurrent_user is not None:
                return concurrent_user
            raise

    new_user = User(
        name=google_user.name,
        email=google_user.email,
        profile_image=google_user.picture,
        google_id=google_user.sub,
    )
    db.add(new_user)
    try:
        db.commit()
        db.refresh(new_user)
        return new_user
    except IntegrityError:
        db.rollback()
        concurrent_by_google = db.scalar(
            select(User).where(User.google_id == google_user.sub)
        )
        if concurrent_by_google is not None:
            return concurrent_by_google

        concurrent_by_email = db.scalar(
            select(User).where(User.email == google_user.email)
        )
        if concurrent_by_email is not None:
            return _link_user_by_verified_email(db, concurrent_by_email, google_user)
        raise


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
        # Token reuse after rotation or logout compromises the whole session family.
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
