from pydantic import BaseModel, Field, field_validator
from typing import Optional


class ExecutionRequest(BaseModel):
    language: str = Field(
        ...,
        min_length=1,
        max_length=50,
        description="Programming language"
    )
    source_code: str = Field(
        ...,
        min_length=1,
        max_length=1_048_576,
        description="Source code"
    )
    stdin: Optional[str] = Field(
        default="",
        max_length=1_048_576,
        description="Standard input"
    )

    @field_validator("language", "source_code")
    @classmethod
    def reject_whitespace_only(cls, value):
        if not value.strip():
            raise ValueError("Field cannot contain only whitespace")
        return value


class ExecutionResponse(BaseModel):
    status: str
    stdout: str = ""
    stderr: str = ""
    compile_output: str = ""
    time: Optional[float] = None
    memory: Optional[int] = None

