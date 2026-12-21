import sys

from fastapi import APIRouter, HTTPException
from app.schemas.execution import ExecutionRequest, ExecutionResponse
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


@router.post("/execute", response_model=ExecutionResponse)
def execute_code(request: ExecutionRequest):
    language = normalize_language(request.language)

    if language not in LANGUAGE_REGISTRY:
        raise HTTPException(
            status_code=400,
            detail=supported_languages_detail(),
        )

    if request.source_code is not None:
        executor_fn = getattr(sys.modules[__name__], f"execute_{language}")
        return executor_fn(request.source_code, request.stdin or "")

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

    return execute_project(language, project, request.stdin or "")
