from typing import TYPE_CHECKING

from sqlalchemy import ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.file import File
    from app.models.folder import Folder
    from app.models.project_member import ProjectMember
    from app.models.repository_link import RepositoryLink
    from app.models.share_link import ShareLink
    from app.models.user import User


class Project(TimestampMixin, Base):
    """Collaborative coding workspace owned by a user."""

    __tablename__ = "projects"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    owner_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )

    owner: Mapped["User"] = relationship(back_populates="projects")
    folders: Mapped[list["Folder"]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
    )
    files: Mapped[list["File"]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
    )
    members: Mapped[list["ProjectMember"]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
    )
    share_links: Mapped[list["ShareLink"]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
    )
    repository_link: Mapped["RepositoryLink | None"] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
        uselist=False,
    )

    def __repr__(self) -> str:
        return f"Project(id={self.id!r}, name={self.name!r}, owner_id={self.owner_id!r})"
