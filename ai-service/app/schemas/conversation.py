"""Conversation schemas. The owning user/organization never come from the body — they are
the Actor from the request headers (core/security.py)."""

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class ConversationCreate(BaseModel):
    title: str | None = Field(default=None, max_length=255)

    model_config = ConfigDict(extra="forbid")


class ConversationUpdate(BaseModel):
    title: str = Field(..., min_length=1, max_length=255)

    model_config = ConfigDict(extra="forbid")


class ConversationResponse(BaseModel):
    id: UUID
    title: str | None = None
    status: str
    created_at: datetime
    updated_at: datetime
