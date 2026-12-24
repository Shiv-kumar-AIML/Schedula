"""Tool contract.

A tool is a narrow, typed, permission-checked operation (blueprint §6.3). Its arguments are
a Pydantic model — the model's JSON is untrusted input and is validated before the handler
runs. Handlers only ever reach data through BusinessClient, i.e. through the API's own
authorization.
"""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

from pydantic import BaseModel

from app.agent.policies import ActionLevel
from app.core.security import Actor
from app.schemas.chat import ChatContext
from app.services.business_client import BusinessClient


@dataclass
class ToolContext:
    actor: Actor
    client: BusinessClient
    # Per-turn memory (one ToolContext per turn): lets a lookup the model repeats in the same turn
    # return the earlier answer with a "don't search again" note instead of hitting the API.
    seen: dict[str, Any] = field(default_factory=dict)
    # What the user wrote this turn, and Pimon's previous reply — for checks done in code (e.g. a
    # meeting time is only proposed when the user gave or picked one).
    user_message: str = ""
    last_reply: str = ""
    # The user's workspace role (from /auth/me): a tool their role may not use is refused with a
    # plain "HR or a manager does this", never run.
    role: str | None = None
    # Set when the question was asked in a team chat (D47): who is in it, and its last messages.
    chat: ChatContext | None = None
    # The user's timezone, for "now" worked out in code.
    time_zone: str | None = None
    # Times find_meeting_slots found this turn: (day, start, end) in the user's timezone, and the
    # same times as text (used when the model can't put the answer together itself).
    found_times: list[tuple[str, str, str]] = field(default_factory=list)
    found_times_text: list[str] = field(default_factory=list)


# What a tool says when a person isn't in the workspace. Measured: with "ask the user who they
# mean" here, the model asked again on every turn — even after "leave him, just add it".
NOT_IN_WORKSPACE = (
    "Not in this workspace: {names}. Say so ONCE, briefly, and never look them up again in this "
    "conversation. Then do what the user asked without them — e.g. busy time or a meeting goes ahead "
    "for the user (their name can go in the title). Ask only if the request makes no sense without them."
)
ALREADY_LOOKED_UP = "You already looked this up in this turn. Use this result; don't search again."


Handler = Callable[[ToolContext, Any], Awaitable[Any]]


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    args_model: type[BaseModel]
    handler: Handler
    level: ActionLevel
    # Keyword category used by agent/tool_planner.py to keep each turn's tool set narrow.
    category: str
    # Shown in the chat while the tool runs ("Looking up your teams…").
    progress_label: str
    # CHANGE/SENSITIVE tools only: the API action their operation is proposed as. Their handler
    # never changes anything — it only builds the operation, which the person confirms in the app.
    approval_action: str | None = None
    # Workspace roles that may use this tool (None = everyone). A tool for HR's or a manager's work
    # isn't even offered to a regular member (D38); the API still checks every request itself.
    roles: frozenset[str] | None = None
    # What it does, in a few plain words, for telling a user whose role can't ("adding employees").
    plain: str | None = None

    def allowed_for(self, role: str | None) -> bool:
        return self.roles is None or (role is not None and role in self.roles)

    def openai_schema(self) -> dict[str, Any]:
        schema = self.args_model.model_json_schema()
        schema.pop("title", None)
        return {
            "type": "function",
            "function": {"name": self.name, "description": self.description, "parameters": schema},
        }
