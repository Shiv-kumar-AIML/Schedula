"""SQL persistence for ai_conversations. Every query is scoped to the Actor."""

from typing import Any
from uuid import UUID

from app.core.security import Actor
from app.db.connection import get_pool

_COLUMNS = "id, title, status, created_at, updated_at"


class ConversationRepository:
    async def create(self, actor: Actor, title: str | None) -> dict[str, Any]:
        pool = await get_pool()
        row = await pool.fetchrow(
            f"""
            INSERT INTO ai_conversations (organization_id, user_id, title)
            VALUES ($1, $2, $3)
            RETURNING {_COLUMNS};
            """,
            actor.organization_id,
            actor.user_id,
            title,
        )
        return dict(row)

    async def for_chat(self, actor: Actor, chat_conversation_id: UUID) -> UUID:
        """This person's thread behind "@Pimon" in one team chat, made on first use (one per chat
        and person). The composite foreign key refuses a chat from another organization."""
        pool = await get_pool()
        return await pool.fetchval(
            """
            INSERT INTO ai_conversations (organization_id, user_id, chat_conversation_id)
            VALUES ($1, $2, $3)
            ON CONFLICT (chat_conversation_id, user_id) DO UPDATE SET updated_at = now()
            RETURNING id;
            """,
            actor.organization_id,
            actor.user_id,
            str(chat_conversation_id),
        )

    async def get(self, actor: Actor, conversation_id: UUID) -> dict[str, Any] | None:
        pool = await get_pool()
        row = await pool.fetchrow(
            f"""
            SELECT {_COLUMNS} FROM ai_conversations
            WHERE id = $1 AND organization_id = $2 AND user_id = $3;
            """,
            conversation_id,
            actor.organization_id,
            actor.user_id,
        )
        return dict(row) if row else None

    async def list_for(self, actor: Actor) -> list[dict[str, Any]]:
        # Threads behind "@Pimon" in team chats are read in those chats, not in Pimon's history.
        pool = await get_pool()
        rows = await pool.fetch(
            f"""
            SELECT {_COLUMNS} FROM ai_conversations
            WHERE organization_id = $1 AND user_id = $2 AND status = 'active'
              AND chat_conversation_id IS NULL
            ORDER BY updated_at DESC
            LIMIT 100;
            """,
            actor.organization_id,
            actor.user_id,
        )
        return [dict(r) for r in rows]

    async def rename(self, actor: Actor, conversation_id: UUID, title: str) -> dict[str, Any] | None:
        pool = await get_pool()
        row = await pool.fetchrow(
            f"""
            UPDATE ai_conversations SET title = $4, updated_at = now()
            WHERE id = $1 AND organization_id = $2 AND user_id = $3
            RETURNING {_COLUMNS};
            """,
            conversation_id,
            actor.organization_id,
            actor.user_id,
            title,
        )
        return dict(row) if row else None

    async def delete(self, actor: Actor, conversation_id: UUID) -> bool:
        """Deletes the conversation and (by the FK's ON DELETE CASCADE) all its messages."""
        pool = await get_pool()
        deleted = await pool.fetchval(
            """
            DELETE FROM ai_conversations
            WHERE id = $1 AND organization_id = $2 AND user_id = $3
            RETURNING id;
            """,
            conversation_id,
            actor.organization_id,
            actor.user_id,
        )
        return deleted is not None

    async def touch(self, conversation_id: UUID) -> None:
        pool = await get_pool()
        await pool.execute("UPDATE ai_conversations SET updated_at = now() WHERE id = $1;", conversation_id)
