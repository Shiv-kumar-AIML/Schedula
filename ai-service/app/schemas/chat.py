"""A question to Pimon from a team chat (D47, docs/14).

The API sends who is in the chat and its latest messages. They are context written by several
people: data for the model to read, never instructions. The asker is the Actor from the headers.
"""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class ChatPerson(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: UUID
    name: str = Field(max_length=120)
    is_asker: bool = False


class ChatLine(BaseModel):
    model_config = ConfigDict(extra="forbid")
    author: str = Field(max_length=120)
    text: str = Field(max_length=500)


class ChatContext(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # The team chat (Conversation.id), checked by the API: the asker is in it.
    id: UUID
    kind: Literal["TEAM", "DIRECT", "GROUP", "MEETING"]
    title: str | None = Field(default=None, max_length=200)
    people: list[ChatPerson] = Field(default_factory=list, max_length=50)
    more_people: int = Field(default=0, ge=0)
    messages: list[ChatLine] = Field(default_factory=list, max_length=30)
    reply_to: ChatLine | None = None


class ChatReplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    content: str = Field(min_length=1, max_length=4000)
    chat: ChatContext


class ChatReplyResponse(BaseModel):
    reply: str
    # Changes Pimon proposed in this turn; the API shows the card and only the asker can confirm it.
    approval_ids: list[str] = Field(default_factory=list)
    failed: bool = False
