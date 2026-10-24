"""SQL persistence for ai_messages. Callers must have already checked the conversation
belongs to the Actor (ConversationRepository.get)."""

import json
from typing import Any
from uuid import UUID

from app.db.connection import get_pool

_COLUMNS = "id, conversation_id, role, content, tool_calls, created_at"


def _row(row: Any) -> dict[str, Any]:
    data = dict(row)
    if isinstance(data.get("tool_calls"), str):
        data["tool_calls"] = json.loads(data["tool_calls"])
    return data


class MessageRepository:
    async def add(
        self,
        conversation_id: UUID,
        role: str,
        content: str | None,
        *,
        tool_calls: list[dict[str, Any]] | None = None,
        tool_call_id: str | None = None,
        name: str | None = None,
        model: str | None = None,
        tokens_used: int | None = None,
    ) -> dict[str, Any]:
        pool = await get_pool()
        row = await pool.fetchrow(
            f"""
            INSERT INTO ai_messages
              (conversation_id, role, content, tool_calls, tool_call_id, name, model, tokens_used)
            VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8)
            RETURNING {_COLUMNS};
            """,
            conversation_id,
            role,
            content,
            json.dumps(tool_calls) if tool_calls is not None else None,
            tool_call_id,
            name,
            model,
            tokens_used,
        )
        return _row(row)

    async def list_visible(self, conversation_id: UUID) -> list[dict[str, Any]]:
        """What the chat UI shows: user messages and assistant replies with text (tool rows and
        tool-call-only assistant rows are internal)."""
        pool = await get_pool()
        rows = await pool.fetch(
            f"""
            SELECT {_COLUMNS} FROM ai_messages
            WHERE conversation_id = $1
              AND role IN ('user', 'assistant') AND content IS NOT NULL AND content <> ''
            ORDER BY created_at ASC;
            """,
            conversation_id,
        )
        return [_row(r) for r in rows]

    async def recent_history(self, conversation_id: UUID, limit: int) -> list[dict[str, Any]]:
        """The last `limit` visible turns, oldest first — the raw history sent to the model.
        Earlier tool results are deliberately not replayed: facts are re-read through tools."""
        pool = await get_pool()
        rows = await pool.fetch(
            """
            SELECT role, content FROM (
              SELECT role, content, created_at FROM ai_messages
              WHERE conversation_id = $1
                AND role IN ('user', 'assistant') AND content IS NOT NULL AND content <> ''
              ORDER BY created_at DESC
              LIMIT $2
            ) recent
            ORDER BY created_at ASC;
            """,
            conversation_id,
            limit,
        )
        return [dict(r) for r in rows]
