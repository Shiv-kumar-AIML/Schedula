"""Message schemas."""

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class GenerateRequest(BaseModel):
    content: str = Field(..., min_length=1, max_length=4000)

    model_config = ConfigDict(extra="forbid")


class MessageResponse(BaseModel):
    id: UUID
    conversation_id: UUID
    role: str
    content: str | None = None
    tool_calls: list[dict[str, Any]] | None = None
    created_at: datetime


class GenerateResponse(BaseModel):
    user_message: MessageResponse
    assistant_message: MessageResponse
