from typing import TYPE_CHECKING

from sqlalchemy import Boolean, CheckConstraint, String, false
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.auth_session import AuthSession
    from app.models.compiler_job import CompilerJob
    from app.models.email_verification_otp import EmailVerificationOtp
    from app.models.github_connection import GitHubConnection
    from app.models.github_oauth_transaction import GitHubOAuthTransaction
    from app.models.password_reset_token import PasswordResetToken
    from app.models.project import Project
    from app.models.project_member import ProjectMember
    from app.models.share_link import ShareLink


class User(TimestampMixin, Base):
    """Registered platform user with explicit mutually exclusive auth_provider."""

    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint(
            "auth_provider IN ('email', 'google')",
            name="ck_users_auth_provider",
        ),
        CheckConstraint(
            "(auth_provider = 'email' AND google_id IS NULL) "
            "OR (auth_provider = 'google' AND google_id IS NOT NULL AND password_hash IS NULL)",
            name="ck_users_provider_credentials",
        ),
    )

    def __init__(self, **kwargs: object) -> None:
        if "auth_provider" not in kwargs:
            kwargs["auth_provider"] = "google" if kwargs.get("google_id") is not None else "email"
        super().__init__(**kwargs)

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    auth_provider: Mapped[str] = mapped_column(
        String(20),
        index=True,
        nullable=False,
        default="email",
    )
    email_verified: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    profile_image: Mapped[str | None] = mapped_column(String(512), nullable=True)
    github: Mapped[str | None] = mapped_column(String(100), nullable=True)
    google_id: Mapped[str | None] = mapped_column(String(255), unique=True, index=True, nullable=True)

    projects: Mapped[list["Project"]] = relationship(
        back_populates="owner",
        cascade="all, delete-orphan",
    )
    auth_sessions: Mapped[list["AuthSession"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )
    password_reset_tokens: Mapped[list["PasswordResetToken"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )
    email_verification_otps: Mapped[list["EmailVerificationOtp"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )
    project_memberships: Mapped[list["ProjectMember"]] = relationship(
        foreign_keys="ProjectMember.user_id",
        back_populates="user",
        cascade="all, delete-orphan",
    )
    created_share_links: Mapped[list["ShareLink"]] = relationship(
        back_populates="creator",
        cascade="all, delete-orphan",
    )
    github_oauth_transactions: Mapped[list["GitHubOAuthTransaction"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )
    github_connection: Mapped["GitHubConnection | None"] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
        uselist=False,
    )
    compiler_jobs: Mapped[list["CompilerJob"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )

    def __repr__(self) -> str:
        return (
            f"User(id={self.id!r}, email={self.email!r}, "
            f"auth_provider={self.auth_provider!r}, email_verified={self.email_verified!r})"
        )
