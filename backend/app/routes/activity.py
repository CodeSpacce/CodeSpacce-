"""Persistent user activity feed and achievement telemetry endpoints."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.compiler_job import CompilerJob
from app.models.file import File
from app.models.project import Project
from app.models.project_member import ProjectMember
from app.models.user import User
from app.routes.auth import get_current_user

router = APIRouter(tags=["telemetry"])


class ActivityItemResponse(BaseModel):
    """Real telemetry event item derived from persisted workspace records."""

    id: str
    type: Literal[
        "project_created",
        "project_opened",
        "file_saved",
        "code_executed",
        "project_deleted",
    ]
    project_id: int | None = None
    project_name: str
    summary: str
    timestamp: int


class AchievementItemResponse(BaseModel):
    """Persisted milestone achievement computed from real user workspace telemetry."""

    id: str
    title: str
    description: str
    category: Literal["projects", "coding", "execution", "consistency"]
    current: int
    target: int
    unlocked: bool
    unlocked_at: int | None = None


def _to_epoch_ms(value: datetime) -> int:
    dt = value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)
    return int(dt.timestamp() * 1000)


def _accessible_projects(db: Session, user_id: int) -> list[Project]:
    member_ids = select(ProjectMember.project_id).where(ProjectMember.user_id == user_id)
    stmt = (
        select(Project)
        .where(or_(Project.owner_id == user_id, Project.id.in_(member_ids)))
        .order_by(Project.updated_at.desc(), Project.id.desc())
    )
    return list(db.scalars(stmt).all())


@router.get("/activity", response_model=list[ActivityItemResponse])
def get_user_activity(
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
    limit: int = Query(default=40, ge=1, le=100),
) -> list[ActivityItemResponse]:
    """Return real chronological workspace activity from persisted database records."""
    projects = _accessible_projects(db, current_user.id)
    project_map = {p.id: p for p in projects}
    events: list[ActivityItemResponse] = []

    for project in projects:
        events.append(
            ActivityItemResponse(
                id=f"project-created-{project.id}",
                type="project_created",
                project_id=project.id,
                project_name=project.name,
                summary=f"Created project {project.name}",
                timestamp=_to_epoch_ms(project.created_at),
            )
        )

    if project_map:
        file_rows = list(
            db.scalars(
                select(File)
                .where(File.project_id.in_(list(project_map.keys())))
                .order_by(File.updated_at.desc(), File.id.desc())
                .limit(limit)
            ).all()
        )
        for file_obj in file_rows:
            proj = project_map.get(file_obj.project_id)
            project_name = proj.name if proj is not None else "Workspace Project"
            events.append(
                ActivityItemResponse(
                    id=f"file-saved-{file_obj.id}-v{file_obj.version}",
                    type="file_saved",
                    project_id=file_obj.project_id,
                    project_name=project_name,
                    summary=f"Saved {file_obj.file_path} (v{file_obj.version})",
                    timestamp=_to_epoch_ms(file_obj.updated_at),
                )
            )

    job_rows = list(
        db.scalars(
            select(CompilerJob)
            .where(CompilerJob.user_id == current_user.id)
            .order_by(CompilerJob.created_at.desc())
            .limit(limit)
        ).all()
    )
    for job in job_rows:
        if job.job_id.startswith("sync-"):
            summary = "Executed code in sandbox"
        elif job.job_id.startswith("debug-"):
            summary = "Ran Python debug session"
        elif job.job_id.startswith("batch-"):
            summary = "Executed batch job in sandbox"
        else:
            summary = f"Submitted execution job {job.job_id[:8]}"
        events.append(
            ActivityItemResponse(
                id=f"compiler-job-{job.job_id}",
                type="code_executed",
                project_id=None,
                project_name="Compiler Sandbox",
                summary=summary,
                timestamp=_to_epoch_ms(job.created_at),
            )
        )

    events.sort(key=lambda item: item.timestamp, reverse=True)
    return events[:limit]


@router.get("/achievements", response_model=list[AchievementItemResponse])
def get_user_achievements(
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
) -> list[AchievementItemResponse]:
    """Compute real achievement milestones from persisted PostgreSQL telemetry."""
    projects = _accessible_projects(db, current_user.id)
    project_ids = [p.id for p in projects]

    file_count = 0
    lang_count = 0
    version_events = 0
    if project_ids:
        file_rows = db.execute(
            select(File.language, File.version).where(File.project_id.in_(project_ids))
        ).all()
        file_count = len(file_rows)
        distinct_languages = {
            lang.strip().lower() for lang, _version in file_rows if lang
        }
        lang_count = len(distinct_languages)
        version_events = sum(max(1, version) for _lang, version in file_rows)

    job_count = int(
        db.scalar(
            select(func.count(CompilerJob.job_id)).where(
                CompilerJob.user_id == current_user.id
            )
        )
        or 0
    )

    project_count = len(projects)
    total_events = project_count + version_events + job_count

    specs = [
        (
            "first-project",
            "First Workspace",
            "Create your first persisted CodeSpacce project.",
            "projects",
            project_count,
            1,
        ),
        (
            "project-builder",
            "Project Architect",
            "Maintain 3 or more projects in your workspace.",
            "projects",
            project_count,
            3,
        ),
        (
            "code-author",
            "Multi-File Author",
            "Create and persist 5 source files across your projects.",
            "coding",
            file_count,
            5,
        ),
        (
            "polyglot-explorer",
            "Polyglot Coder",
            "Author files in 3 distinct programming languages.",
            "coding",
            lang_count,
            3,
        ),
        (
            "compiler-runner",
            "Sandbox Runner",
            "Run asynchronous sandboxed compiler executions.",
            "execution",
            job_count,
            1,
        ),
        (
            "active-streak",
            "Consistent Builder",
            "Accumulate 10 persisted workspace actions (projects, saves, runs).",
            "consistency",
            total_events,
            10,
        ),
    ]

    latest_ts = _to_epoch_ms(projects[0].updated_at) if projects else None
    return [
        AchievementItemResponse(
            id=item_id,
            title=title,
            description=desc,
            category=cat,  # type: ignore[arg-type]
            current=min(current, target),
            target=target,
            unlocked=current >= target,
            unlocked_at=latest_ts if current >= target else None,
        )
        for item_id, title, desc, cat, current, target in specs
    ]
