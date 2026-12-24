"""Authenticated compiler proxy routes forwarding requests from :8000 to :8001."""

from __future__ import annotations

from collections import OrderedDict
import threading
from typing import Annotated, Any
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.database import Settings, get_db, get_settings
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

_MAX_TRACKED_JOB_OWNERS = 1024
_job_owner_lock = threading.Lock()
_job_owners: OrderedDict[str, int] = OrderedDict()


def _record_job_owner(job_id: str, user_id: int) -> None:
    with _job_owner_lock:
        _job_owners[job_id] = user_id
        _job_owners.move_to_end(job_id)
        while len(_job_owners) > _MAX_TRACKED_JOB_OWNERS:
            _job_owners.popitem(last=False)


def _check_job_owner(job_id: str, user_id: int) -> None:
    with _job_owner_lock:
        owner = _job_owners.get(job_id)
    if owner is not None and owner != user_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to view this execution job.",
        )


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
        project_service.get_owned_project(db, project_id=project_id, user_id=user_id)


def _correlation_id(request: Request) -> str:
    return request.headers.get("X-Request-ID") or str(uuid.uuid4())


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
        return client.execute(_strip_project_id(payload), request_id=_correlation_id(request))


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
    if isinstance(res, dict) and isinstance(res.get("job_id"), str):
        _record_job_owner(res["job_id"], current_user.id)
    return res


@router.get("/executions/{job_id}", response_model=CompilerJobStatusProxyResponse)
def get_execution_status_via_proxy(
    job_id: str,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, Any]:
    _check_job_owner(job_id, current_user.id)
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
        return client.execute_batch(forward_body, request_id=_correlation_id(request))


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
        return client.debug(forward_body, request_id=_correlation_id(request))
