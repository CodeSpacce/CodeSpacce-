import threading
import time
import uuid

from app.database import SessionLocal
from app.models import File, Folder, Project, User
from app.schemas.file import FileCreate
from app.schemas.folder import FolderUpdate
from app.services import file_service, folder_service
from app.services.exceptions import ResourceNotFoundError


def _seed_workspace() -> tuple[int, int, int]:
    with SessionLocal() as db:
        suffix = uuid.uuid4().hex[:10]
        user = User(
            name="Concurrency User",
            email=f"concurrency-{suffix}@example.com",
            google_id=f"google-conc-{suffix}",
        )
        db.add(user)
        db.flush()

        project = Project(name="Concurrency Project", owner_id=user.id)
        db.add(project)
        db.flush()

        folder = Folder(name="src", project_id=project.id)
        db.add(folder)
        db.commit()
        return user.id, project.id, folder.id


def _cleanup_user(user_id: int) -> None:
    with SessionLocal() as db:
        user = db.get(User, user_id)
        if user is not None:
            db.delete(user)
            db.commit()


def test_concurrent_folder_rename_and_file_create_serializes_via_project_lock(
    monkeypatch,
) -> None:
    user_id, project_id, folder_id = _seed_workspace()
    lock_acquired = threading.Event()
    errors: list[BaseException] = []
    created_file_path: list[str] = []

    original_sync = folder_service._sync_descendant_file_paths

    def paused_sync(db, *, project_id: int, root_folder_id: int) -> None:
        original_sync(db, project_id=project_id, root_folder_id=root_folder_id)
        lock_acquired.set()
        # Hold the project row lock briefly while the second thread attempts create_file
        time.sleep(0.25)

    monkeypatch.setattr(folder_service, "_sync_descendant_file_paths", paused_sync)

    def rename_worker() -> None:
        try:
            with SessionLocal() as db:
                folder_service.update_folder(
                    db,
                    project_id=project_id,
                    folder_id=folder_id,
                    owner_id=user_id,
                    data=FolderUpdate(name="core"),
                )
        except BaseException as exc:  # pragma: no cover - captured for assertion
            errors.append(exc)

    def create_file_worker() -> None:
        try:
            assert lock_acquired.wait(timeout=5.0)
            with SessionLocal() as db:
                created = file_service.create_file(
                    db,
                    project_id=project_id,
                    owner_id=user_id,
                    data=FileCreate(
                        name="main.py",
                        language="python",
                        folder_id=folder_id,
                        content="print('ok')",
                    ),
                )
                created_file_path.append(created.file_path)
        except BaseException as exc:  # pragma: no cover - captured for assertion
            errors.append(exc)

    try:
        t1 = threading.Thread(target=rename_worker)
        t2 = threading.Thread(target=create_file_worker)
        t1.start()
        t2.start()
        t1.join(timeout=10.0)
        t2.join(timeout=10.0)

        assert errors == []
        assert created_file_path == ["core/main.py"]

        with SessionLocal() as verify_db:
            persisted = verify_db.query(File).filter(File.project_id == project_id).one()
            assert persisted.file_path == "core/main.py"
    finally:
        _cleanup_user(user_id)


def test_concurrent_folder_delete_and_file_create_returns_not_found(
    monkeypatch,
) -> None:
    user_id, project_id, folder_id = _seed_workspace()
    lock_acquired = threading.Event()
    create_result: list[BaseException | str] = []

    original_get_folder = folder_service.get_project_folder

    def paused_get_folder(db, *, project_id: int, folder_id: int) -> Folder:
        folder = original_get_folder(db, project_id=project_id, folder_id=folder_id)
        if threading.current_thread().name == "delete-worker":
            lock_acquired.set()
            time.sleep(0.25)
        return folder

    monkeypatch.setattr(folder_service, "get_project_folder", paused_get_folder)

    def delete_worker() -> None:
        with SessionLocal() as db:
            folder_service.delete_folder(
                db,
                project_id=project_id,
                folder_id=folder_id,
                owner_id=user_id,
            )

    def create_file_worker() -> None:
        assert lock_acquired.wait(timeout=5.0)
        with SessionLocal() as db:
            try:
                file_service.create_file(
                    db,
                    project_id=project_id,
                    owner_id=user_id,
                    data=FileCreate(
                        name="orphan.py",
                        language="python",
                        folder_id=folder_id,
                    ),
                )
                create_result.append("unexpected-success")
            except BaseException as exc:
                create_result.append(exc)

    try:
        t1 = threading.Thread(target=delete_worker, name="delete-worker")
        t2 = threading.Thread(target=create_file_worker, name="create-worker")
        t1.start()
        t2.start()
        t1.join(timeout=10.0)
        t2.join(timeout=10.0)

        assert len(create_result) == 1
        assert isinstance(create_result[0], ResourceNotFoundError)
    finally:
        _cleanup_user(user_id)
