"""Pydantic request and response schemas for backend-to-compiler proxy routes."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class CompilerProjectFile(BaseModel):
    model_config = ConfigDict(extra="forbid")

    path: str = Field(..., min_length=1)
    content: str = Field(...)


class CompilerExecuteProxyRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    project_id: int | None = Field(default=None, ge=1)
    language: str = Field(..., min_length=1, max_length=50)
    source_code: str | None = Field(default=None, max_length=1_048_576)
    entry_point: str | None = Field(default=None, max_length=300)
    files: list[CompilerProjectFile] | None = None
    stdin: str | None = Field(default="", max_length=1_048_576)


class CompilerBatchProxyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[CompilerExecuteProxyRequest] = Field(..., min_length=1, max_length=10)
    fail_fast: bool = False


class CompilerDebugProxyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: int | None = Field(default=None, ge=1)
    language: str = Field(..., min_length=1, max_length=50)
    source_code: str = Field(..., min_length=1, max_length=1_048_576)
    breakpoints: list[int] = Field(default_factory=list, max_length=20)
    stdin: str | None = Field(default="", max_length=1_048_576)
    max_events: int = Field(default=50, ge=1, le=200)


class CompilerLanguagesProxyResponse(BaseModel):
    languages: list[str]


class CompilerExecutionProxyResponse(BaseModel):
    status: str
    stdout: str = ""
    stderr: str = ""
    compile_output: str = ""
    time: float | None = None
    memory: int | None = None


class CompilerAsyncSubmitProxyResponse(BaseModel):
    job_id: str
    status: str
    language: str
    mode: str
    created_at: float


class CompilerJobStatusProxyResponse(BaseModel):
    job_id: str
    language: str
    mode: str
    status: str
    created_at: float
    started_at: float | None = None
    completed_at: float | None = None
    error: str | None = None
    result: CompilerExecutionProxyResponse | None = None


class CompilerBatchProxyResponse(BaseModel):
    total: int
    succeeded: int
    failed: int
    skipped: int
    results: list[dict[str, Any]]
