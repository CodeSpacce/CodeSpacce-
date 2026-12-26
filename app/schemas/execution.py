from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from typing import Optional

from app.services.project_workspace import (
    MAX_PROJECT_FILE_BYTES,
    _encode_utf8_strict,
    validate_project_submission,
)

MAX_STDIN_BYTES = MAX_PROJECT_FILE_BYTES


class ProjectFile(BaseModel):
    model_config = ConfigDict(extra="forbid")

    path: str = Field(
        ...,
        min_length=1,
        description="Relative POSIX file path inside the project workspace",
    )
    content: str = Field(
        ...,
        description="UTF-8 source file content",
    )


class ExecutionRequest(BaseModel):
    # Ignore unknown top-level keys on legacy single-file requests while rejecting them in multi-file mode below.
    model_config = ConfigDict(extra="ignore")

    language: str = Field(
        ...,
        min_length=1,
        max_length=50,
        description="Programming language",
    )
    source_code: Optional[str] = Field(
        default=None,
        max_length=1_048_576,
        description="Single-file source code (mutually exclusive with files/entry_point)",
    )
    entry_point: Optional[str] = Field(
        default=None,
        max_length=300,
        description="Entry-point file path for multi-file execution",
    )
    files: Optional[list[ProjectFile]] = Field(
        default=None,
        description="Multi-file project files (mutually exclusive with source_code)",
    )
    stdin: Optional[str] = Field(
        default="",
        max_length=1_048_576,
        description="Standard input",
    )

    @field_validator("language")
    @classmethod
    def reject_whitespace_only_language(cls, value):
        if not value.strip():
            raise ValueError("Field cannot contain only whitespace")
        return value

    @field_validator("stdin")
    @classmethod
    def validate_stdin_utf8_bytes(cls, value):
        if value is None:
            return value
        encoded = _encode_utf8_strict(value, "stdin")
        if len(encoded) > MAX_STDIN_BYTES:
            raise ValueError(
                f"stdin exceeds maximum size of {MAX_STDIN_BYTES} UTF-8 bytes"
            )
        return value

    @model_validator(mode="before")
    @classmethod
    def reject_extra_fields_in_multifile_mode(cls, data):
        if isinstance(data, dict) and data.get("files") is not None:
            allowed_fields = set(cls.model_fields.keys())
            extra_keys = sorted(key for key in data.keys() if key not in allowed_fields)
            if extra_keys:
                extras = ", ".join(extra_keys)
                raise ValueError(f"Unsupported fields in multi-file request: {extras}")
        return data

    @model_validator(mode="after")
    def validate_execution_mode(self):
        has_single = self.source_code is not None
        has_files = self.files is not None

        if has_single and has_files:
            raise ValueError("Provide either 'source_code' or 'files', not both")

        if not has_single and not has_files:
            raise ValueError("Either 'source_code' or 'files' must be provided")

        if has_single:
            if self.entry_point is not None:
                raise ValueError("'entry_point' is only supported in multi-file mode")
            if not self.source_code or not self.source_code.strip():
                raise ValueError("Field cannot contain only whitespace")
            encoded_source = _encode_utf8_strict(self.source_code, "source_code")
            if len(encoded_source) > MAX_PROJECT_FILE_BYTES:
                raise ValueError(
                    f"source_code exceeds maximum size of {MAX_PROJECT_FILE_BYTES} UTF-8 bytes"
                )
            return self

        if self.entry_point is None or not self.entry_point.strip():
            raise ValueError("'entry_point' is required in multi-file mode")

        raw_files = [(f.path, f.content) for f in self.files]
        validate_project_submission(self.entry_point, raw_files)
        return self


class ExecutionResponse(BaseModel):
    status: str
    stdout: str = ""
    stderr: str = ""
    compile_output: str = ""
    time: Optional[float] = None
    memory: Optional[int] = Field(
        default=None,
        ge=0,
        description=(
            "Peak execution memory usage in kilobytes (KB) when reliably "
            "measurable by the sandbox; null when unavailable."
        ),
    )


class AsyncExecutionSubmitResponse(BaseModel):
    job_id: str
    status: str
    language: str
    mode: str
    created_at: float


class ExecutionJobStatusResponse(BaseModel):
    job_id: str
    language: str
    mode: str
    status: str
    created_at: float
    started_at: Optional[float] = None
    completed_at: Optional[float] = None
    error: Optional[str] = None
    result: Optional[ExecutionResponse] = None


class BatchExecutionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[ExecutionRequest] = Field(..., min_length=1, max_length=10)
    fail_fast: bool = False


class BatchExecutionItemResponse(BaseModel):
    index: int
    language: str
    status: str
    result: Optional[ExecutionResponse] = None
    error: Optional[str] = None


class BatchExecutionResponse(BaseModel):
    total: int
    succeeded: int
    failed: int
    skipped: int
    results: list[BatchExecutionItemResponse]


class DebugBreakpointRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    language: str = Field(..., min_length=1, max_length=50)
    source_code: str = Field(..., min_length=1, max_length=1_048_576)
    breakpoints: list[int] = Field(default_factory=list, max_length=20)
    stdin: Optional[str] = Field(default="", max_length=1_048_576)
    max_events: int = Field(default=50, ge=1, le=200)

    @field_validator("language")
    @classmethod
    def _validate_debug_lang(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Field cannot contain only whitespace")
        return value

    @field_validator("source_code")
    @classmethod
    def _validate_debug_source(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Field cannot contain only whitespace")
        if len(_encode_utf8_strict(value, "source_code")) > MAX_PROJECT_FILE_BYTES:
            raise ValueError(f"source_code exceeds maximum size of {MAX_PROJECT_FILE_BYTES} UTF-8 bytes")
        return value

    @field_validator("stdin")
    @classmethod
    def _validate_debug_stdin(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return value
        if len(_encode_utf8_strict(value, "stdin")) > MAX_STDIN_BYTES:
            raise ValueError(f"stdin exceeds maximum size of {MAX_STDIN_BYTES} UTF-8 bytes")
        return value

    @field_validator("breakpoints")
    @classmethod
    def _validate_breakpoints(cls, value: list[int]) -> list[int]:
        for ln in value:
            if ln < 1 or ln > 50_000:
                raise ValueError("Breakpoint line numbers must be between 1 and 50000")
        return sorted(set(value))


class DebugEvent(BaseModel):
    step: int
    event: str
    line: int
    function: str
    locals: dict[str, str] = Field(default_factory=dict)


class DebugTraceResponse(BaseModel):
    status: str
    stdout: str = ""
    stderr: str = ""
    events: list[DebugEvent] = Field(default_factory=list)
    time: Optional[float] = None
    memory: Optional[int] = None

