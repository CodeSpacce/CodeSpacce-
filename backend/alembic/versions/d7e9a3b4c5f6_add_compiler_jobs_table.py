"""add compiler_jobs table for persistent job ownership

Revision ID: d7e9a3b4c5f6
Revises: c4d8e2f1a9b0
Create Date: 2026-12-25 20:52:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "d7e9a3b4c5f6"
down_revision: Union[str, Sequence[str], None] = "c4d8e2f1a9b0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Create compiler_jobs table."""
    op.create_table(
        "compiler_jobs",
        sa.Column("job_id", sa.String(length=64), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("job_id"),
    )
    op.create_index(
        op.f("ix_compiler_jobs_user_id"),
        "compiler_jobs",
        ["user_id"],
        unique=False,
    )


def downgrade() -> None:
    """Drop compiler_jobs table."""
    op.drop_index(op.f("ix_compiler_jobs_user_id"), table_name="compiler_jobs")
    op.drop_table("compiler_jobs")
