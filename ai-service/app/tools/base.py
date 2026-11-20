"""Tool contract.

A tool is a narrow, typed, permission-checked operation (blueprint §6.3). Its arguments are
a Pydantic model — the model's JSON is untrusted input and is validated before the handler
runs. Handlers only ever reach data through BusinessClient, i.e. through the API's own
authorization.
"""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from pydantic import BaseModel

from app.agent.policies import ActionLevel
from app.core.security import Actor
from app.services.business_client import BusinessClient


@dataclass
class ToolContext:
    actor: Actor
    client: BusinessClient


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

    def openai_schema(self) -> dict[str, Any]:
        schema = self.args_model.model_json_schema()
        schema.pop("title", None)
        return {
            "type": "function",
            "function": {"name": self.name, "description": self.description, "parameters": schema},
        }
