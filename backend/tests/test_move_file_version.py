"""Regression tests for file_service.move_file version increment (BUG-0013)."""

from __future__ import annotations

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.database.base import Base
from app.models.file import File
from app.models.folder import Folder
from app.models.project import Project
from app.models.user import User
from app.schemas.file import FileMove, FileUpdate
from app.services import file_service
from app.services.exceptions import ResourceConflictError


def test_move_file_increments_version_and_prevents_stale_overwrite() -> None:
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)

    with Session(engine) as db:
        owner = User(name="Owner", email="owner@example.com")
        db.add(owner)
        db.flush()

        project = Project(name="Proj", description=None, owner_id=owner.id)
        db.add(project)
        db.flush()

        folder = Folder(name="src", project_id=project.id, parent_folder_id=None)
        db.add(folder)
        db.flush()

        file_obj = File(
            name="main.py",
            file_path="main.py",
            language="python",
            content="print(1)",
            project_id=project.id,
            folder_id=None,
            version=1,
        )
        db.add(file_obj)
        db.commit()
        db.refresh(file_obj)

        # No-op move (folder unchanged) leaves version intact
        noop = file_service.move_file(
            db,
            project_id=project.id,
            file_id=file_obj.id,
            owner_id=owner.id,
            data=FileMove(folder_id=None),
        )
        assert noop.version == 1

        # Moving file to src/ increments version 1 -> 2
        moved = file_service.move_file(
            db,
            project_id=project.id,
            file_id=file_obj.id,
            owner_id=owner.id,
            data=FileMove(folder_id=folder.id),
        )
        assert moved.folder_id == folder.id
        assert moved.file_path == "src/main.py"
        assert moved.version == 2

        # Stale editor holding expected_version=1 must fail with ResourceConflictError
        with pytest.raises(ResourceConflictError):
            file_service.update_file(
                db,
                project_id=project.id,
                file_id=file_obj.id,
                owner_id=owner.id,
                data=FileUpdate(content="stale write", expected_version=1),
            )
