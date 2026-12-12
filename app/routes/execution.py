from fastapi import APIRouter, HTTPException
from app.schemas.execution import ExecutionRequest, ExecutionResponse
from app.services.executor import execute_python, execute_c, execute_cpp, execute_java

router = APIRouter()


@router.post("/execute", response_model=ExecutionResponse)
def execute_code(request: ExecutionRequest):
    language = request.language.strip().lower()

    if language == "python":
        return execute_python(request.source_code, request.stdin or "")

    elif language == "c":
        return execute_c(request.source_code, request.stdin or "")

    elif language == "cpp":
        return execute_cpp(request.source_code, request.stdin or "")

    elif language == "java":
        return execute_java(request.source_code, request.stdin or "")

    else:
        raise HTTPException(
            status_code=400,
            detail="Currently supported languages: Python, C, C++, Java"
        )
