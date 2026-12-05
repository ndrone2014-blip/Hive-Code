"""Shared request/response schemas."""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ------------------------------------------------------------------------- auth

class RegisterIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=10, max_length=200)
    name: str = Field(default="", max_length=120)

    @field_validator("password")
    @classmethod
    def strong(cls, v: str) -> str:
        if v.lower() == v or v.upper() == v or not any(c.isdigit() for c in v):
            raise ValueError("Use at least 10 characters with upper and lower case letters and a number.")
        return v


class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=200)


class EmailIn(BaseModel):
    email: EmailStr


class TokenIn(BaseModel):
    token: str = Field(min_length=10, max_length=200)


class ResetIn(BaseModel):
    token: str = Field(min_length=10, max_length=200)
    password: str = Field(min_length=10, max_length=200)

    _strong = field_validator("password")(RegisterIn.strong.__func__)


class ChangePasswordIn(BaseModel):
    current_password: str = Field(default="", max_length=200)
    new_password: str = Field(min_length=10, max_length=200)

    _strong = field_validator("new_password")(RegisterIn.strong.__func__)


class UserOut(ORM):
    id: uuid.UUID
    email: str
    name: str
    avatar_url: str | None
    role: str
    email_verified: bool
    skill_level: str | None
    onboarding: dict | None
    preferences: dict
    has_password: bool = False
    google_linked: bool = False
    drive_connected: bool = False
    username: str | None = None
    totp_enabled: bool = False
    created_at: datetime


class ProfileIn(BaseModel):
    name: str | None = Field(default=None, max_length=120)
    skill_level: str | None = Field(default=None, pattern="^(beginner|intermediate|advanced)$")
    preferences: dict | None = None

    @field_validator("preferences")
    @classmethod
    def small(cls, v: dict | None) -> dict | None:
        if v is not None and len(str(v)) > 4000:
            raise ValueError("Preferences are too large.")
        return v


class OnboardingIn(BaseModel):
    answers: dict = Field(default_factory=dict)
    score: int = Field(ge=0, le=100)
    goals: list[str] = Field(default_factory=list, max_length=10)
    languages: list[str] = Field(default_factory=list, max_length=20)


# --------------------------------------------------------------------- projects

class ProjectIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2000)
    language: str = Field(default="python", max_length=40)
    template: str | None = Field(default=None, max_length=60)


class ProjectPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=2000)
    language: str | None = Field(default=None, max_length=40)
    archived: bool | None = None
    folder: str | None = Field(default=None, max_length=120)
    tags: list[str] | None = Field(default=None, max_length=12)
    favorite: bool | None = None
    settings: dict | None = None


class ProjectOut(ORM):
    id: uuid.UUID
    owner_id: uuid.UUID
    name: str
    description: str
    language: str
    archived: bool
    size_bytes: int
    folder: str = ""
    tags: list[str] = []
    favorite: bool = False
    settings: dict = {}
    last_opened_at: datetime | None = None
    created_at: datetime
    updated_at: datetime
    role: str = "owner"


class FileOut(ORM):
    id: uuid.UUID
    path: str
    is_dir: bool
    size_bytes: int
    updated_at: datetime


class FileWrite(BaseModel):
    path: str = Field(max_length=255)
    content: str = Field(default="", max_length=2_000_000)


class FileCreate(BaseModel):
    path: str = Field(max_length=255)
    content: str = Field(default="", max_length=2_000_000)
    is_dir: bool = False


class FileRename(BaseModel):
    path: str = Field(max_length=255)
    new_path: str = Field(max_length=255)
