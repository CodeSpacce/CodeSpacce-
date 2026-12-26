import sys

from fastapi import APIRouter, HTTPException, status
from app.schemas.execution import (
    AsyncExecutionSubmitResponse,
    BatchExecutionRequest,
    BatchExecutionResponse,
    DebugBreakpointRequest,
    DebugTraceResponse,
    ExecutionJobStatusResponse,
    ExecutionRequest,
    ExecutionResponse,
)
from app.services.debugger import debug_python_trace, supports_sandbox_debug
from app.services.executor import (
    execute_python,
    execute_c,
    execute_cpp,
    execute_java,
    execute_javascript,
    execute_php,
    execute_ruby,
    execute_go,
    execute_project,
)
from app.services.job_queue import JOB_QUEUE, QueueFullError
from app.services.languages import (
    LANGUAGE_REGISTRY,
    normalize_language,
    supported_languages_detail,
)
from app.services.project_workspace import (
    validate_language_project,
    validate_project_submission,
)

router = APIRouter()


def _prepare_dispatch(request: ExecutionRequest):
    """Validate language/project constraints and return (language, mode, callable)."""
    language = normalize_language(request.language)

    if language not in LANGUAGE_REGISTRY:
        raise HTTPException(
            status_code=400,
            detail=supported_languages_detail(),
        )

    stdin_val = request.stdin or ""
    if request.source_code is not None:
        executor_fn = getattr(sys.modules[__name__], f"execute_{language}")
        return language, "single_file", lambda: executor_fn(request.source_code, stdin_val)

    spec = LANGUAGE_REGISTRY[language]
    raw_files = [(f.path, f.content) for f in (request.files or [])]
    try:
        validated_files, norm_entry, total_bytes = validate_project_submission(
            request.entry_point or "", raw_files
        )
        project = validate_language_project(
            spec, norm_entry, validated_files, total_bytes
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    return language, "multi_file", lambda: execute_project(language, project, stdin_val)


@router.post("/execute", response_model=ExecutionResponse)
def execute_code(request: ExecutionRequest):
    _, _, dispatch_fn = _prepare_dispatch(request)
    return dispatch_fn()


@router.post(
    "/execute/async",
    response_model=AsyncExecutionSubmitResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
def execute_code_async(request: ExecutionRequest):
    language, mode, dispatch_fn = _prepare_dispatch(request)
    try:
        job = JOB_QUEUE.submit_async(dispatch_fn, language=language, mode=mode)
    except QueueFullError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    return AsyncExecutionSubmitResponse(
        job_id=job.job_id,
        status=job.status,
        language=job.language,
        mode=job.mode,
        created_at=job.created_at,
    )


@router.get("/executions/{job_id}", response_model=ExecutionJobStatusResponse)
def get_execution_status(job_id: str):
    job = JOB_QUEUE.get_job(job_id)
    if job is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Execution job not found",
        )
    return ExecutionJobStatusResponse(
        job_id=job.job_id,
        language=job.language,
        mode=job.mode,
        status=job.status,
        created_at=job.created_at,
        started_at=job.started_at,
        completed_at=job.completed_at,
        error=job.error,
        result=job.result,
    )


@router.post("/execute/batch", response_model=BatchExecutionResponse)
def execute_batch(request: BatchExecutionRequest):
    prepared: list[tuple[str, object]] = []
    for item in request.items:
        language, _, dispatch_fn = _prepare_dispatch(item)
        prepared.append((language, dispatch_fn))
    return JOB_QUEUE.run_batch(prepared, fail_fast=request.fail_fast)  # type: ignore[arg-type]


@router.post("/debug", response_model=DebugTraceResponse)
def debug_code(request: DebugBreakpointRequest):
    language = normalize_language(request.language)
    if language not in LANGUAGE_REGISTRY:
        raise HTTPException(status_code=400, detail=supported_languages_detail())
    if not supports_sandbox_debug(language):
        raise HTTPException(
            status_code=400,
            detail="Sandboxed breakpoint trace debugging is currently supported for Python only.",
        )
    return debug_python_trace(
        request.source_code,
        request.breakpoints,
        request.stdin or "",
        max_events=request.max_events,
    )
