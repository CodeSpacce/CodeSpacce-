"""add auth_provider, email_verified, and email_verification_otps table

Revision ID: 9e4b2c18a7f1
Revises: 7c3a9f10b4e2
Create Date: 2026-12-22 14:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "9e4b2c18a7f1"
down_revision: Union[str, Sequence[str], None] = "7c3a9f10b4e2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema cleanly while preserving all existing verified users."""
    op.add_column("users", sa.Column("auth_provider", sa.String(length=20), nullable=True))
    op.add_column("users", sa.Column("email_verified", sa.Boolean(), nullable=True))

    # Backfill existing accounts based on verified stored credentials.
    op.execute(
        "UPDATE users "
        "SET auth_provider = 'google', email_verified = TRUE, password_hash = NULL "
        "WHERE google_id IS NOT NULL"
    )
    op.execute(
        "UPDATE users "
        "SET auth_provider = 'email', email_verified = TRUE "
        "WHERE google_id IS NULL AND password_hash IS NOT NULL"
    )
    op.execute(
        "UPDATE users "
        "SET auth_provider = COALESCE(auth_provider, 'email'), "
        "email_verified = COALESCE(email_verified, FALSE) "
        "WHERE auth_provider IS NULL OR email_verified IS NULL"
    )

    op.alter_column("users", "auth_provider", existing_type=sa.String(length=20), nullable=False)
    op.alter_column(
        "users",
        "email_verified",
        existing_type=sa.Boolean(),
        nullable=False,
        server_default=sa.false(),
    )

    op.create_index(op.f("ix_users_auth_provider"), "users", ["auth_provider"], unique=False)
    op.create_check_constraint(
        "ck_users_auth_provider",
        "users",
        "auth_provider IN ('email', 'google')",
    )
    op.create_check_constraint(
        "ck_users_provider_credentials",
        "users",
        "(auth_provider = 'email' AND google_id IS NULL) "
        "OR (auth_provider = 'google' AND google_id IS NOT NULL AND password_hash IS NULL)",
    )

    op.create_table(
        "email_verification_otps",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("otp_hash", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("attempt_count", sa.Integer(), nullable=False),
        sa.Column("max_attempts", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_email_verification_otps_user_id"),
        "email_verification_otps",
        ["user_id"],
        unique=False,
    )
    op.create_index(
        "ix_email_otps_user_created",
        "email_verification_otps",
        ["user_id", "created_at"],
        unique=False,
    )
    op.create_index(
        "ix_email_otps_user_used",
        "email_verification_otps",
        ["user_id", "used_at"],
        unique=False,
    )


def downgrade() -> None:
    """Downgrade schema cleanly."""
    op.drop_index("ix_email_otps_user_used", table_name="email_verification_otps")
    op.drop_index("ix_email_otps_user_created", table_name="email_verification_otps")
    op.drop_index(op.f("ix_email_verification_otps_user_id"), table_name="email_verification_otps")
    op.drop_table("email_verification_otps")

    op.drop_constraint("ck_users_provider_credentials", "users", type_="check")
    op.drop_constraint("ck_users_auth_provider", "users", type_="check")
    op.drop_index(op.f("ix_users_auth_provider"), table_name="users")
    op.drop_column("users", "email_verified")
    op.drop_column("users", "auth_provider")
