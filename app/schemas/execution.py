from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from typing import Optional

from app.services.project_workspace import validate_project_submission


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

