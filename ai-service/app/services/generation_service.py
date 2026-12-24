"""One chat turn end-to-end: persist the user message, run the agent, persist the reply.

The streaming variant runs the turn in a background task feeding a queue, so a browser that
disconnects mid-reply doesn't lose the saved answer — it is there on reload.
"""

import asyncio
import json
from collections.abc import AsyncIterator
from typing import Any
from uuid import UUID

from app.core.config import get_settings
from app.core.exceptions import LLMUnavailableError
from app.core.logging import get_logger
from app.core.security import Actor
from app.repositories.conversation_repository import ConversationRepository
from app.repositories.message_repository import MessageRepository
from app.schemas.chat import ChatContext, ChatReplyResponse
from app.schemas.message import GenerateResponse, MessageResponse
from app.services.agent_service import AgentService
from app.services.business_client import BusinessApiError
from app.services.conversation_service import ConversationService

logger = get_logger(__name__)

# Streaming turns still running after their client left — held so they aren't garbage-collected.
_background_turns: set[asyncio.Task[None]] = set()

_FALLBACK_REPLY = "Sorry — I couldn't finish that just now. Please try again in a moment."


def sse_frame(payload: dict[str, Any]) -> str:
    return f"data: {json.dumps(payload, default=str)}\n\n"


class GenerationService:
    def __init__(
        self,
        conversations: ConversationService | None = None,
        messages: MessageRepository | None = None,
        agent: AgentService | None = None,
        conversation_repo: ConversationRepository | None = None,
    ) -> None:
        self.messages = messages or MessageRepository()
        self.conversation_repo = conversation_repo or ConversationRepository()
        self.conversations = conversations or ConversationService(self.conversation_repo, self.messages)
        self.agent = agent or AgentService()

    async def _turn(
        self, actor: Actor, conversation_id: UUID, content: str, chat: ChatContext | None = None
    ) -> AsyncIterator[dict[str, Any]]:
        """Yields agent events plus {"type": "user_message"} first and a saved {"type": "done"} last.
        In a team chat the chat itself is the history (it includes Pimon's earlier replies)."""
        await self.conversations.require(actor, conversation_id)
        history = (
            []
            if chat
            else await self.messages.recent_history(conversation_id, get_settings().MAX_HISTORY_MESSAGES)
        )
        user_row = await self.messages.add(conversation_id, "user", content)
        yield {"type": "user_message", "message": MessageResponse(**user_row)}

        final: dict[str, Any] | None = None
        try:
            async for event in self.agent.run(
                actor, str(conversation_id), history, content, **({"chat": chat} if chat else {})
            ):
                if event["type"] == "done":
                    final = event
                else:
                    yield event
        except (LLMUnavailableError, BusinessApiError) as exc:
            logger.warning("Turn failed: %s", exc)
        except Exception:
            logger.exception("Turn failed unexpectedly")

        if final is None:
            # Any half-streamed text is dropped before the fallback reply replaces it.
            yield {"type": "reset"}
            final = {
                "content": _FALLBACK_REPLY,
                "model": None,
                "tokens_used": None,
                "trace": [],
                "failed": True,
            }

        for row in final["trace"]:
            await self.messages.add(
                conversation_id,
                row["role"],
                row.get("content"),
                tool_calls=row.get("tool_calls"),
                tool_call_id=row.get("tool_call_id"),
                name=row.get("name"),
            )
        assistant_row = await self.messages.add(
            conversation_id,
            "assistant",
            final["content"] or _FALLBACK_REPLY,
            model=final["model"],
            tokens_used=final["tokens_used"],
        )
        await self.conversation_repo.touch(conversation_id)
        yield {
            "type": "done",
            "message": MessageResponse(**assistant_row),
            **({"failed": True} if final.get("failed") else {}),
        }

    async def generate(self, actor: Actor, conversation_id: UUID, content: str) -> GenerateResponse:
        user_message: MessageResponse | None = None
        assistant_message: MessageResponse | None = None
        async for event in self._turn(actor, conversation_id, content):
            if event["type"] == "user_message":
                user_message = event["message"]
            elif event["type"] == "done":
                assistant_message = event["message"]
        assert user_message is not None and assistant_message is not None
        return GenerateResponse(user_message=user_message, assistant_message=assistant_message)

    async def reply_in_chat(self, actor: Actor, content: str, chat: ChatContext) -> ChatReplyResponse:
        """One turn asked from a team chat (D47): the asker's own thread, the chat as context."""
        conversation_id = await self.conversation_repo.for_chat(actor, chat.id)
        approvals: list[str] = []
        reply = _FALLBACK_REPLY
        failed = True
        async for event in self._turn(actor, conversation_id, content, chat):
            if event["type"] == "approval_required":
                approvals.append(event["approval"]["id"])
            elif event["type"] == "done":
                reply = event["message"].content or _FALLBACK_REPLY
                failed = bool(event.get("failed"))
        return ChatReplyResponse(reply=reply, approval_ids=approvals, failed=failed)

    async def generate_stream(self, actor: Actor, conversation_id: UUID, content: str) -> AsyncIterator[str]:
        # Ownership is checked before the 200 + stream starts, so a wrong id is a plain 404.
        await self.conversations.require(actor, conversation_id)
        queue: asyncio.Queue[str | None] = asyncio.Queue()

        async def produce() -> None:
            try:
                async for event in self._turn(actor, conversation_id, content):
                    if "message" in event and isinstance(event["message"], MessageResponse):
                        event = {**event, "message": event["message"].model_dump(mode="json")}
                    await queue.put(sse_frame(event))
            except Exception:
                logger.exception("Streaming turn failed")
                await queue.put(sse_frame({"type": "error", "message": _FALLBACK_REPLY}))
            finally:
                await queue.put(None)

        task = asyncio.create_task(produce())
        _background_turns.add(task)
        task.add_done_callback(_background_turns.discard)
        # If the client disconnects this generator is closed, but the task keeps running and
        # still saves the reply.
        while (item := await queue.get()) is not None:
            yield item
