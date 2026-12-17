from datetime import datetime

from pydantic import BaseModel, ConfigDict


class UserResponse(BaseModel):
    """Public authenticated user profile returned by API endpoints."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    email: str
    profile_image: str | None = None
    created_at: datetime
    updated_at: datetime


class TokenResponse(BaseModel):
    """Short-lived access token response returned on session refresh."""

    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserResponse


class LogoutResponse(BaseModel):
    """Confirmation returned after session logout."""

    message: str
