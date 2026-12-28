from datetime import datetime
import re
from typing import Literal
from urllib.parse import urlparse

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

EMAIL_REGEX = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
GITHUB_HANDLE_REGEX = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$")


def _validate_normalized_email(value: str) -> str:
    cleaned = value.strip().lower()
    if not EMAIL_REGEX.match(cleaned):
        raise ValueError("Enter a valid email address.")
    return cleaned


def _validate_optional_github_handle(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip().lstrip("@")
    if not cleaned:
        return None
    if not GITHUB_HANDLE_REGEX.match(cleaned):
        raise ValueError("Enter a valid GitHub username (letters, numbers, single hyphens).")
    return cleaned


def _validate_optional_profile_image(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if len(cleaned) > 512:
        raise ValueError("Profile image URL must be 512 characters or fewer.")
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.netloc:
        raise ValueError("Profile image URL must start with http:// or https://.")
    return cleaned


def _validate_password_strength(value: str) -> str:
    if len(value) < 8:
        raise ValueError("Password must be at least 8 characters.")
    if not value.strip():
        raise ValueError("Password cannot contain only whitespace.")
    has_letter = any(ch.isalpha() for ch in value)
    has_digit = any(ch.isdigit() for ch in value)
    if not (has_letter and has_digit):
        raise ValueError("Password must include at least one letter and one number.")
    return value


class UserResponse(BaseModel):
    """Public authenticated user profile returned by API endpoints."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    email: str
    auth_provider: Literal["email", "google"]
    email_verified: bool
    profile_image: str | None = None
    github: str | None = None
    created_at: datetime
    updated_at: datetime


class TokenResponse(BaseModel):
    """Short-lived access token response returned on login and session refresh."""

    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserResponse


class LogoutResponse(BaseModel):
    """Confirmation returned after session logout."""

    message: str


class RegisterRequest(BaseModel):
    """Request payload for email/password account registration."""

    name: str = Field(..., min_length=2, max_length=255)
    email: str = Field(..., min_length=3, max_length=255)
    password: str = Field(..., min_length=8, max_length=128)
    github: str | None = Field(default=None, max_length=100)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Full name must be at least 2 characters.")
        return cleaned

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        return _validate_normalized_email(value)

    @field_validator("password")
    @classmethod
    def validate_password(cls, value: str) -> str:
        return _validate_password_strength(value)

    @field_validator("github")
    @classmethod
    def clean_github(cls, value: str | None) -> str | None:
        return _validate_optional_github_handle(value)


class ProfileUpdateRequest(BaseModel):
    """Request payload for updating the authenticated user's profile."""

    name: str | None = Field(default=None, min_length=2, max_length=255)
    profile_image: str | None = Field(default=None, max_length=512)
    github: str | None = Field(default=None, max_length=100)

    @model_validator(mode="before")
    @classmethod
    def reject_null_name(cls, data: object) -> object:
        if isinstance(data, dict) and "name" in data and data["name"] is None:
            raise ValueError("Display name cannot be null.")
        return data

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Full name must be at least 2 characters.")
        return cleaned

    @field_validator("profile_image")
    @classmethod
    def validate_profile_image(cls, value: str | None) -> str | None:
        return _validate_optional_profile_image(value)

    @field_validator("github")
    @classmethod
    def clean_github(cls, value: str | None) -> str | None:
        return _validate_optional_github_handle(value)


class RegisterResponse(BaseModel):
    """Confirmation after initiating email/password registration and dispatching OTP."""

    email: str
    requires_otp: bool = True
    expires_in_seconds: int
    resend_cooldown_seconds: int
    message: str


class VerifyOtpRequest(BaseModel):
    """Request payload to verify a 4-digit email registration OTP."""

    email: str = Field(..., min_length=3, max_length=255)
    code: str = Field(..., min_length=4, max_length=4)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        return _validate_normalized_email(value)

    @field_validator("code")
    @classmethod
    def clean_code(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) != 4 or not cleaned.isdigit():
            raise ValueError("Enter a valid 4-digit verification code.")
        return cleaned


class ResendOtpRequest(BaseModel):
    """Request payload to resend an email verification OTP."""

    email: str = Field(..., min_length=3, max_length=255)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        return _validate_normalized_email(value)


class ResendOtpResponse(BaseModel):
    """Confirmation returned when a verification OTP email is resent."""

    sent: bool = True
    cooldown_seconds: int
    message: str


class LoginRequest(BaseModel):
    """Request payload for email and password authentication."""

    email: str = Field(..., min_length=3, max_length=255)
    password: str = Field(..., min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        return _validate_normalized_email(value)


class ForgotPasswordRequest(BaseModel):
    """Request payload to trigger a password reset email."""

    email: str = Field(..., min_length=3, max_length=255)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        return _validate_normalized_email(value)


class ForgotPasswordResponse(BaseModel):
    """Generic confirmation returned regardless of whether the email exists."""

    message: str


class ResetPasswordRequest(BaseModel):
    """Request payload to reset password using a single-use reset token."""

    token: str = Field(..., min_length=16, max_length=512)
    new_password: str = Field(..., min_length=8, max_length=128)

    @field_validator("token")
    @classmethod
    def clean_token(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Reset token is required.")
        return cleaned

    @field_validator("new_password")
    @classmethod
    def validate_new_password(cls, value: str) -> str:
        return _validate_password_strength(value)


class ResetPasswordResponse(BaseModel):
    """Confirmation returned after password reset succeeds."""

    message: str
