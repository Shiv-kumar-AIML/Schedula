"""Conversation business logic over the repositories (always scoped to the Actor)."""

from uuid import UUID

from app.core.exceptions import NotFoundError
from app.core.security import Actor
from app.repositories.conversation_repository import ConversationRepository
from app.repositories.message_repository import MessageRepository
from app.schemas.conversation import ConversationCreate, ConversationResponse, ConversationUpdate
from app.schemas.message import MessageResponse


class ConversationService:
    def __init__(
        self,
        conversations: ConversationRepository | None = None,
        messages: MessageRepository | None = None,
    ) -> None:
        self.conversations = conversations or ConversationRepository()
        self.messages = messages or MessageRepository()

    async def create(self, actor: Actor, payload: ConversationCreate) -> ConversationResponse:
        return ConversationResponse(**await self.conversations.create(actor, payload.title))

    async def list_for(self, actor: Actor) -> list[ConversationResponse]:
        return [ConversationResponse(**row) for row in await self.conversations.list_for(actor)]

    async def require(self, actor: Actor, conversation_id: UUID) -> ConversationResponse:
        """The conversation if it is the actor's — otherwise 404, never "forbidden", so
        another user's conversation ids can't be probed."""
        row = await self.conversations.get(actor, conversation_id)
        if row is None:
            raise NotFoundError("Conversation not found")
        return ConversationResponse(**row)

    async def rename(
        self, actor: Actor, conversation_id: UUID, payload: ConversationUpdate
    ) -> ConversationResponse:
        row = await self.conversations.rename(actor, conversation_id, payload.title.strip())
        if row is None:
            raise NotFoundError("Conversation not found")
        return ConversationResponse(**row)

    async def delete(self, actor: Actor, conversation_id: UUID) -> None:
        if not await self.conversations.delete(actor, conversation_id):
            raise NotFoundError("Conversation not found")

    async def list_messages(self, actor: Actor, conversation_id: UUID) -> list[MessageResponse]:
        await self.require(actor, conversation_id)
        return [MessageResponse(**row) for row in await self.messages.list_visible(conversation_id)]
