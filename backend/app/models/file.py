from typing import TYPE_CHECKING

from sqlalchemy import ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.folder import Folder
    from app.models.project import Project


class File(TimestampMixin, Base):
    """Source code file belonging to a project and optional parent folder."""

    __tablename__ = "files"
    __table_args__ = (
        UniqueConstraint(
            "project_id",
            "file_path",
            name="uq_files_project_file_path",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    file_path: Mapped[str] = mapped_column(String(1024), nullable=False)
    language: Mapped[str] = mapped_column(String(64), nullable=False)
    content: Mapped[str | None] = mapped_column(Text, nullable=True)
    version: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=1,
        server_default="1",
    )
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    folder_id: Mapped[int | None] = mapped_column(
        ForeignKey("folders.id", ondelete="CASCADE"),
        index=True,
        nullable=True,
    )

    project: Mapped["Project"] = relationship(back_populates="files")
    folder: Mapped["Folder | None"] = relationship(back_populates="files")

    def __repr__(self) -> str:
        return f"File(id={self.id!r}, file_path={self.file_path!r}, project_id={self.project_id!r})"
