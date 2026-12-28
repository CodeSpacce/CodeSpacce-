"""add user github column

Revision ID: e1f2a3b4c5d6
Revises: d7e9a3b4c5f6
Create Date: 2026-12-28 16:40:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "e1f2a3b4c5d6"
down_revision: Union[str, Sequence[str], None] = "d7e9a3b4c5f6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Add nullable github handle column to users."""
    op.add_column(
        "users",
        sa.Column("github", sa.String(length=100), nullable=True),
    )


def downgrade() -> None:
    """Drop github handle column from users."""
    op.drop_column("users", "github")
