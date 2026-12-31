"""Authenticated compiler proxy routes forwarding requests from :8000 to :8001."""

from __future__ import annotations

from typing import Annotated, Any
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.database import Settings, get_db, get_settings
from app.integrations.backend_contracts import ProjectRole
from app.models.compiler_job import CompilerJob
from app.models.user import User
from app.routes.auth import get_current_user
from app.schemas.compiler import (
    CompilerAsyncSubmitProxyResponse,
    CompilerBatchProxyRequest,
    CompilerBatchProxyResponse,
    CompilerDebugProxyRequest,
    CompilerExecuteProxyRequest,
    CompilerExecutionProxyResponse,
    CompilerJobStatusProxyResponse,
    CompilerLanguagesProxyResponse,
)
from app.services import project_service
from app.services.compiler_client import CompilerServiceClient
from app.services.rate_limiter import COMPILER_QUOTA_LIMITER

router = APIRouter(prefix="/compiler", tags=["compiler"])


def _strip_project_id(payload: CompilerExecuteProxyRequest) -> dict[str, Any]:
    data = payload.model_dump(exclude={"project_id"}, exclude_none=True)
    return data


def _verify_project_if_present(
    db: Session,
    *,
    project_id: int | None,
    user_id: int,
) -> None:
    if project_id is not None:
        project_service.get_project_for_role(
            db,
            project_id=project_id,
            user_id=user_id,
            min_role=ProjectRole.EDITOR,
        )


def _correlation_id(request: Request) -> str:
    return request.headers.get("X-Request-ID") or str(uuid.uuid4())


_TELEMETRY_JOB_PREFIXES = ("sync-", "batch-", "debug-")


def _record_sync_execution_event(db: Session, *, user_id: int, prefix: str) -> None:
    """Persist a lightweight CompilerJob telemetry entry for sync/debug runs."""
    try:
        db.add(CompilerJob(job_id=f"{prefix}-{uuid.uuid4().hex[:24]}", user_id=user_id))
        db.commit()
    except SQLAlchemyError:
        db.rollback()


@router.get("/languages", response_model=CompilerLanguagesProxyResponse)
def list_compiler_languages(
    request: Request,
    _current_user: Annotated[User, Depends(get_current_user)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, Any]:
    client = CompilerServiceClient(settings)
    return client.list_languages(request_id=_correlation_id(request))


@router.get("/health")
def compiler_worker_health(
    request: Request,
    _current_user: Annotated[User, Depends(get_current_user)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, Any]:
    client = CompilerServiceClient(settings)
    return client.worker_health(request_id=_correlation_id(request))


@router.post("/execute", response_model=CompilerExecutionProxyResponse)
def execute_via_proxy(
    payload: CompilerExecuteProxyRequest,
    request: Request,
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, Any]:
    _verify_project_if_present(db, project_id=payload.project_id, user_id=current_user.id)
    COMPILER_QUOTA_LIMITER.check_rate_limit(
        current_user.id,
        max_requests=settings.compiler_rate_limit_requests,
        window_seconds=settings.compiler_rate_limit_window_seconds,
    )
    client = CompilerServiceClient(settings)
    with COMPILER_QUOTA_LIMITER.concurrency_slot(
        current_user.id, max_concurrent=settings.compiler_max_concurrent_per_user
    ):
        result = client.execute(_strip_project_id(payload), request_id=_correlation_id(request))
    _record_sync_execution_event(db, user_id=current_user.id, prefix="sync")
    return result


@router.post(
    "/execute/async",
    response_model=CompilerAsyncSubmitProxyResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
def execute_async_via_proxy(
    payload: CompilerExecuteProxyRequest,
    request: Request,
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, Any]:
    _verify_project_if_present(db, project_id=payload.project_id, user_id=current_user.id)
    COMPILER_QUOTA_LIMITER.check_rate_limit(
        current_user.id,
        max_requests=settings.compiler_rate_limit_requests,
        window_seconds=settings.compiler_rate_limit_window_seconds,
    )
    client = CompilerServiceClient(settings)
    res = client.submit_async(_strip_project_id(payload), request_id=_correlation_id(request))
    job_id = res.get("job_id") if isinstance(res, dict) else None
    if not isinstance(job_id, str) or not job_id.strip():
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Compiler service did not return a valid job_id.",
        )
    try:
        db.add(CompilerJob(job_id=job_id, user_id=current_user.id))
        db.commit()
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Failed to persist execution job ownership.",
        ) from exc
    return res


@router.get("/executions/{job_id}", response_model=CompilerJobStatusProxyResponse)
def get_execution_status_via_proxy(
    job_id: str,
    request: Request,
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, Any]:
    try:
        job_record = db.get(CompilerJob, job_id)
    except SQLAlchemyError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to verify execution job ownership.",
        ) from exc

    if job_record is None or job_record.user_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to view this execution job.",
        )
    if job_record.job_id.startswith(_TELEMETRY_JOB_PREFIXES):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Execution job status is only available for async jobs.",
        )

    client = CompilerServiceClient(settings)
    return client.get_job_status(job_id, request_id=_correlation_id(request))


@router.post("/execute/batch", response_model=CompilerBatchProxyResponse)
def execute_batch_via_proxy(
    payload: CompilerBatchProxyRequest,
    request: Request,
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, Any]:
    for item in payload.items:
        _verify_project_if_present(db, project_id=item.project_id, user_id=current_user.id)
    COMPILER_QUOTA_LIMITER.check_rate_limit(
        current_user.id,
        max_requests=settings.compiler_rate_limit_requests,
        window_seconds=settings.compiler_rate_limit_window_seconds,
    )
    client = CompilerServiceClient(settings)
    forward_body = {
        "items": [_strip_project_id(item) for item in payload.items],
        "fail_fast": payload.fail_fast,
    }
    with COMPILER_QUOTA_LIMITER.concurrency_slot(
        current_user.id, max_concurrent=settings.compiler_max_concurrent_per_user
    ):
        result = client.execute_batch(forward_body, request_id=_correlation_id(request))
    _record_sync_execution_event(db, user_id=current_user.id, prefix="batch")
    return result


@router.post("/debug")
def debug_via_proxy(
    payload: CompilerDebugProxyRequest,
    request: Request,
    db: Annotated[Session, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, Any]:
    _verify_project_if_present(db, project_id=payload.project_id, user_id=current_user.id)
    COMPILER_QUOTA_LIMITER.check_rate_limit(
        current_user.id,
        max_requests=settings.compiler_rate_limit_requests,
        window_seconds=settings.compiler_rate_limit_window_seconds,
    )
    client = CompilerServiceClient(settings)
    forward_body = payload.model_dump(exclude={"project_id"}, exclude_none=True)
    with COMPILER_QUOTA_LIMITER.concurrency_slot(
        current_user.id, max_concurrent=settings.compiler_max_concurrent_per_user
    ):
        result = client.debug(forward_body, request_id=_correlation_id(request))
    _record_sync_execution_event(db, user_id=current_user.id, prefix="debug")
    return result
