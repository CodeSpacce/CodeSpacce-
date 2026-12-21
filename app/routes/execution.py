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
)
from app.services.languages import (
    LANGUAGE_REGISTRY,
    normalize_language,
    supported_languages_detail,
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

    executor_fn = getattr(sys.modules[__name__], f"execute_{language}")
    return executor_fn(request.source_code, request.stdin or "")
