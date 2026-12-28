"""Authenticated backend AI & static code-analysis assistant endpoint."""

from __future__ import annotations

import os
import re
from typing import Annotated, Literal

from fastapi import APIRouter, Depends
import httpx
from pydantic import BaseModel, Field

from app.models.user import User
from app.routes.auth import get_current_user

router = APIRouter(prefix="/assistant", tags=["assistant"])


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


def _check_delimiter_balance(source: str) -> list[AssistantDiagnostic]:
    diagnostics: list[AssistantDiagnostic] = []
    pairs = {"(": ")", "[": "]", "{": "}"}
    closing = {")": "(", "]": "[", "}": "{"}
    stack: list[tuple[str, int]] = []

    for lineno, line in enumerate(source.splitlines(), start=1):
        in_quote: str | None = None
        escaped = False
        for ch in line:
            if escaped:
                escaped = False
                continue
            if ch == "\\" and in_quote:
                escaped = True
                continue
            if in_quote:
                if ch == in_quote:
                    in_quote = None
                continue
            if ch in {'"', "'"}:
                in_quote = ch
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
        diagnostics.extend(_check_delimiter_balance(snippet))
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


def _try_configured_llm(payload: AssistantChatRequest) -> AssistantChatResponse | None:
    api_key = (
        os.getenv("CODESPACCE_AI_API_KEY") or os.getenv("OPENAI_API_KEY") or ""
    ).strip()
    if not api_key:
        return None
    base_url = (
        os.getenv("CODESPACCE_AI_BASE_URL") or "https://api.openai.com/v1"
    ).rstrip("/")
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
    except Exception:
        pass
    return None


@router.post("/chat", response_model=AssistantChatResponse)
def assistant_chat(
    payload: AssistantChatRequest,
    _current_user: Annotated[User, Depends(get_current_user)],
) -> AssistantChatResponse:
    """Respond using configured LLM backend or deterministic static code analyzer."""
    llm_response = _try_configured_llm(payload)
    if llm_response is not None:
        return llm_response
    return _analyze_source_context(payload)
