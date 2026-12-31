"""Authenticated backend AI & static code-analysis assistant endpoint."""

from __future__ import annotations

import logging
import os
import re
from typing import Annotated, Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, Request
import httpx
from pydantic import BaseModel, Field

from app.models.user import User
from app.routes.auth import get_current_user
from app.services.rate_limiter import AUTH_RATE_LIMITER

router = APIRouter(prefix="/assistant", tags=["assistant"])
logger = logging.getLogger("app.assistant")

ASSISTANT_CHAT_MAX_REQUESTS = 20
ASSISTANT_CHAT_WINDOW_SECONDS = 60


class AssistantChatRequest(BaseModel):
    """Prompt and optional active file context sent from Workspace AI Assistant."""

    prompt: str = Field(..., min_length=1, max_length=4000)
    action: str | None = Field(default=None, max_length=120)
    file_name: str | None = Field(default=None, max_length=255)
    language: str | None = Field(default=None, max_length=64)
    selected_code: str | None = Field(default=None, max_length=16000)
    file_content: str | None = Field(default=None, max_length=32000)


class AssistantDiagnostic(BaseModel):
    """Static analysis observation derived from source context."""

    severity: Literal["info", "warning", "error"]
    line: int | None = None
    message: str


class AssistantChatResponse(BaseModel):
    """Structured assistant reply from configured LLM or static code analyzer."""

    reply: str
    mode: Literal["llm", "static-analysis"]
    model: str
    diagnostics: list[AssistantDiagnostic] = Field(default_factory=list)


def _check_delimiter_balance(
    source: str,
    language: str = "plaintext",
) -> list[AssistantDiagnostic]:
    """Check (), [], {} balance while skipping comments and string/template literals."""
    diagnostics: list[AssistantDiagnostic] = []
    pairs = {"(": ")", "[": "]", "{": "}"}
    closing = {")": "(", "]": "[", "}": "{"}
    stack: list[tuple[str, int]] = []

    norm_lang = (language or "plaintext").strip().lower()
    supports_hash = norm_lang in {"python", "python3", "py", "ruby", "rb", "php", "plaintext"}
    supports_slash = norm_lang not in {"python", "python3", "py", "ruby", "rb"}
    supports_triple = norm_lang in {"python", "python3", "py"}
    supports_backtick = norm_lang in {"javascript", "js", "typescript", "ts", "go", "golang"}

    lineno = 1
    i = 0
    n = len(source)
    while i < n:
        ch = source[i]
        if ch == "\n":
            lineno += 1
            i += 1
            continue

        if supports_hash and ch == "#":
            while i < n and source[i] != "\n":
                i += 1
            continue

        if supports_slash and source.startswith("//", i):
            while i < n and source[i] != "\n":
                i += 1
            continue

        if supports_slash and source.startswith("/*", i):
            i += 2
            while i < n and not source.startswith("*/", i):
                if source[i] == "\n":
                    lineno += 1
                i += 1
            i = min(n, i + 2)
            continue

        if supports_triple and (source.startswith('"""', i) or source.startswith("'''", i)):
            triple = source[i : i + 3]
            i += 3
            while i < n and not source.startswith(triple, i):
                if source[i] == "\\":
                    if i + 1 < n and source[i + 1] == "\n":
                        lineno += 1
                    i += 2
                    continue
                if source[i] == "\n":
                    lineno += 1
                i += 1
            i = min(n, i + 3)
            continue

        if supports_backtick and ch == "`":
            i += 1
            while i < n and source[i] != "`":
                if source[i] == "\\" and norm_lang != "go" and norm_lang != "golang":
                    if i + 1 < n and source[i + 1] == "\n":
                        lineno += 1
                    i += 2
                    continue
                if source[i] == "\n":
                    lineno += 1
                i += 1
            i = min(n, i + 1)
            continue

        if ch in {'"', "'"}:
            quote = ch
            i += 1
            while i < n:
                cur = source[i]
                if cur == "\\":
                    if i + 1 < n and source[i + 1] == "\n":
                        lineno += 1
                    i += 2
                    continue
                if cur == quote:
                    i += 1
                    break
                if cur == "\n":
                    break
                i += 1
            continue

        if ch in pairs:
            stack.append((ch, lineno))
        elif ch in closing:
            if not stack or stack[-1][0] != closing[ch]:
                diagnostics.append(
                    AssistantDiagnostic(
                        severity="error",
                        line=lineno,
                        message=f"Unmatched closing '{ch}' at line {lineno}.",
                    )
                )
            else:
                stack.pop()
        i += 1

    for open_ch, open_line in stack[:3]:
        diagnostics.append(
            AssistantDiagnostic(
                severity="error",
                line=open_line,
                message=f"Unclosed '{open_ch}' opened at line {open_line}.",
            )
        )
    return diagnostics


def _analyze_source_context(payload: AssistantChatRequest) -> AssistantChatResponse:
    snippet = (payload.selected_code or payload.file_content or "").strip()
    file_label = payload.file_name or "active buffer"
    lang = (payload.language or "plaintext").strip().lower()
    diagnostics: list[AssistantDiagnostic] = []

    if snippet:
        diagnostics.extend(_check_delimiter_balance(snippet, lang))
        for lineno, raw in enumerate(snippet.splitlines(), start=1):
            if re.search(r"\b(TODO|FIXME|XXX)\b", raw):
                diagnostics.append(
                    AssistantDiagnostic(
                        severity="info",
                        line=lineno,
                        message=f"Marker comment on line {lineno}: {raw.strip()[:90]}",
                    )
                )
        if lang == "python" and re.search(r"\bexcept\s*:", snippet):
            diagnostics.append(
                AssistantDiagnostic(
                    severity="warning",
                    message="Bare `except:` catches system interrupts; prefer catching specific exception types.",
                )
            )
        if lang in {"c", "cpp"} and re.search(r"\bgets\s*\(", snippet):
            diagnostics.append(
                AssistantDiagnostic(
                    severity="warning",
                    message="Unsafe `gets()` call detected; use bounded `fgets()` instead.",
                )
            )

    lines = snippet.splitlines() if snippet else []
    summary_parts: list[str] = [
        f"Static analysis for `{file_label}` ({lang}, {len(lines)} lines):"
    ]
    if diagnostics:
        summary_parts.append(
            "Detected findings:\n"
            + "\n".join(
                f"- [{d.severity.upper()}] {d.message}" for d in diagnostics[:5]
            )
        )
    elif snippet:
        summary_parts.append("No structural delimiter or common static lint issues detected in the inspected snippet.")
    else:
        summary_parts.append("No source buffer was supplied; open or select code to inspect it directly.")

    prompt_lower = payload.prompt.lower()
    action_lower = (payload.action or "").lower()
    if "debug" in prompt_lower or "debug" in action_lower:
        summary_parts.append(
            "Debug checklist: verify edge-case inputs on stdin, run with Ctrl+Enter (or Python Sandbox Debugger for step traces), and inspect stderr line numbers."
        )
    elif "explain" in prompt_lower or "explain" in action_lower:
        fn_matches = re.findall(r"(?:def|function|fn|func)\s+([A-Za-z_][A-Za-z0-9_]*)", snippet)
        if fn_matches:
            summary_parts.append(f"Functions/procedures found: {', '.join(fn_matches[:8])}.")
        else:
            summary_parts.append("Review control flow top-to-bottom starting from your entry point.")
    elif "improve" in prompt_lower or "improve" in action_lower:
        summary_parts.append(
            "Improvement tips: validate inputs early, extract repeated logic into small helpers, and keep file versions synced before concurrent saves."
        )
    else:
        summary_parts.append(
            "Server static analyzer processed your request. Set `OPENAI_API_KEY` (or `CODESPACCE_AI_API_KEY`) on the backend to enable generative completions."
        )

    return AssistantChatResponse(
        reply="\n\n".join(summary_parts),
        mode="static-analysis",
        model="codespacce-static-analyzer-v1",
        diagnostics=diagnostics,
    )


def _log_llm_fallback(
    *,
    failure_category: str,
    provider_host: str,
    model: str,
    request_id: str | None,
    status_code: int | None = None,
    error_type: str | None = None,
) -> None:
    logger.warning(
        "assistant_llm_fallback category=%s provider=%s model=%s request_id=%s status_code=%s error_type=%s fallback_used=true",
        failure_category,
        provider_host,
        model,
        request_id or "-",
        status_code if status_code is not None else "-",
        error_type or "-",
        extra={
            "failure_category": failure_category,
            "provider_host": provider_host,
            "model": model,
            "request_id": request_id,
            "status_code": status_code,
            "error_type": error_type,
            "fallback_used": True,
        },
    )


def _try_configured_llm(
    payload: AssistantChatRequest,
    *,
    request_id: str | None = None,
) -> AssistantChatResponse | None:
    api_key = (
        os.getenv("CODESPACCE_AI_API_KEY") or os.getenv("OPENAI_API_KEY") or ""
    ).strip()
    if not api_key:
        return None
    base_url = (
        os.getenv("CODESPACCE_AI_BASE_URL") or "https://api.openai.com/v1"
    ).rstrip("/")
    provider_host = urlsplit(base_url).netloc or "unknown"
    model = (os.getenv("CODESPACCE_AI_MODEL") or "gpt-4o-mini").strip()

    context_block = payload.selected_code or payload.file_content or ""
    user_content = payload.prompt
    if context_block:
        user_content += (
            f"\n\nFile: {payload.file_name or 'untitled'} ({payload.language or 'text'})\n"
            f"```\n{context_block[:8000]}\n```"
        )
    try:
        with httpx.Client(timeout=20.0) as client:
            resp = client.post(
                f"{base_url}/chat/completions",
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": model,
                    "messages": [
                        {
                            "role": "system",
                            "content": "You are CodeSpacce's concise coding assistant. Give accurate, actionable answers.",
                        },
                        {"role": "user", "content": user_content},
                    ],
                    "max_tokens": 600,
                },
            )
            if resp.status_code == 200:
                data = resp.json()
                content = (
                    data.get("choices", [{}])[0]
                    .get("message", {})
                    .get("content", "")
                    .strip()
                )
                if content:
                    return AssistantChatResponse(
                        reply=content,
                        mode="llm",
                        model=model,
                        diagnostics=[],
                    )
                _log_llm_fallback(
                    failure_category="empty_response",
                    provider_host=provider_host,
                    model=model,
                    request_id=request_id,
                    status_code=resp.status_code,
                )
            else:
                _log_llm_fallback(
                    failure_category="http_error",
                    provider_host=provider_host,
                    model=model,
                    request_id=request_id,
                    status_code=resp.status_code,
                )
    except httpx.TimeoutException as exc:
        _log_llm_fallback(
            failure_category="timeout",
            provider_host=provider_host,
            model=model,
            request_id=request_id,
            error_type=type(exc).__name__,
        )
    except httpx.RequestError as exc:
        _log_llm_fallback(
            failure_category="network_error",
            provider_host=provider_host,
            model=model,
            request_id=request_id,
            error_type=type(exc).__name__,
        )
    except Exception as exc:
        _log_llm_fallback(
            failure_category="unexpected_error",
            provider_host=provider_host,
            model=model,
            request_id=request_id,
            error_type=type(exc).__name__,
        )
    return None


@router.post("/chat", response_model=AssistantChatResponse)
def assistant_chat(
    request: Request,
    payload: AssistantChatRequest,
    current_user: Annotated[User, Depends(get_current_user)],
) -> AssistantChatResponse:
    """Respond using configured LLM backend or deterministic static code analyzer."""
    AUTH_RATE_LIMITER.check_rate_limit(
        f"assistant:chat:user:{current_user.id}",
        max_requests=ASSISTANT_CHAT_MAX_REQUESTS,
        window_seconds=ASSISTANT_CHAT_WINDOW_SECONDS,
        detail="Assistant rate limit exceeded. Please wait before sending another request.",
    )
    raw_request_id = request.headers.get("x-request-id", "").strip()
    safe_request_id = re.sub(r"[^A-Za-z0-9_.-]", "", raw_request_id)[:64] or None
    llm_response = _try_configured_llm(payload, request_id=safe_request_id)
    if llm_response is not None:
        return llm_response
    return _analyze_source_context(payload)
