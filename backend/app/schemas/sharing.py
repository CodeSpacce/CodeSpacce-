"""Pydantic schemas for project sharing, member invitations, and share links."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.integrations.backend_contracts import ProjectRole


class MemberInviteRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=255)
    role: Literal[ProjectRole.VIEWER, ProjectRole.EDITOR] = ProjectRole.VIEWER

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if "@" not in cleaned or " " in cleaned:
            raise ValueError("Valid email address is required.")
        return cleaned


class MemberRoleUpdateRequest(BaseModel):
    role: Literal[ProjectRole.VIEWER, ProjectRole.EDITOR]


class ProjectMemberResponse(BaseModel):
    id: int
    project_id: int
    user_id: int
    role: ProjectRole
    user_email: str | None = None
    user_name: str | None = None
    invited_by: int | None = None
    created_at: datetime


class ShareLinkCreateRequest(BaseModel):
    permission: Literal[ProjectRole.VIEWER, ProjectRole.EDITOR] = ProjectRole.VIEWER
    expires_in_hours: int | None = Field(default=72, ge=1, le=24 * 30)
    single_use: bool = False


class ShareLinkResponse(BaseModel):
    id: int
    project_id: int
    permission: ProjectRole
    expires_at: datetime | None = None
    revoked_at: datetime | None = None
    single_use: bool = False
    redeemed_at: datetime | None = None
    created_by: int
    created_at: datetime


class ShareLinkCreatedResponse(ShareLinkResponse):
    """Returned once upon link creation; never retrievable afterward."""

    share_token: str


class ShareLinkRedeemRequest(BaseModel):
    token: str = Field(..., min_length=16, max_length=256)


class ShareLinkRedeemResponse(BaseModel):
    project_id: int
    role: ProjectRole
    joined: bool
