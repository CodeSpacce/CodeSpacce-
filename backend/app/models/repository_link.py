from typing import TYPE_CHECKING, Any

from sqlalchemy import BigInteger, ForeignKey, JSON, String
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.github_connection import GitHubConnection
    from app.models.project import Project


class RepositoryLink(TimestampMixin, Base):
    """Link between a CodeSpacce project and a GitHub repository/branch."""

    __tablename__ = "repository_links"

    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"),
        unique=True,
        nullable=False,
    )
    github_connection_id: Mapped[int | None] = mapped_column(
        ForeignKey("github_connections.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    repository_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    repository_full_name: Mapped[str] = mapped_column(String(255), nullable=False)
    default_branch: Mapped[str] = mapped_column(String(255), nullable=False)
    selected_branch: Mapped[str] = mapped_column(String(255), nullable=False)
    last_synced_sha: Mapped[str | None] = mapped_column(String(64), nullable=True)
    sync_metadata: Mapped[dict[str, Any]] = mapped_column(
        JSON().with_variant(JSONB(), "postgresql"),
        nullable=False,
        default=dict,
    )

    project: Mapped["Project"] = relationship(back_populates="repository_link")
    github_connection: Mapped["GitHubConnection | None"] = relationship(
        back_populates="repository_links",
    )

    def __repr__(self) -> str:
        return (
            f"RepositoryLink(id={self.id!r}, project_id={self.project_id!r}, "
            f"repository_full_name={self.repository_full_name!r}, "
            f"selected_branch={self.selected_branch!r})"
        )
