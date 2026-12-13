from typing import TYPE_CHECKING

from sqlalchemy import ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.file import File
    from app.models.project import Project


class Folder(TimestampMixin, Base):
    """Hierarchical folder inside a project."""

    __tablename__ = "folders"
    __table_args__ = (
        UniqueConstraint(
            "project_id",
            "parent_folder_id",
            "name",
            name="uq_folders_project_parent_name",
            postgresql_nulls_not_distinct=True,
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    parent_folder_id: Mapped[int | None] = mapped_column(
        ForeignKey("folders.id", ondelete="CASCADE"),
        index=True,
        nullable=True,
    )

    project: Mapped["Project"] = relationship(back_populates="folders")
    parent_folder: Mapped["Folder | None"] = relationship(
        remote_side="Folder.id",
        back_populates="subfolders",
    )
    subfolders: Mapped[list["Folder"]] = relationship(
        back_populates="parent_folder",
        cascade="all, delete-orphan",
    )
    files: Mapped[list["File"]] = relationship(
        back_populates="folder",
        cascade="all, delete-orphan",
    )

    def __repr__(self) -> str:
        return f"Folder(id={self.id!r}, name={self.name!r}, project_id={self.project_id!r})"
