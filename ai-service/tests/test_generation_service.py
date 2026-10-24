import json
from datetime import UTC, datetime
from uuid import uuid4

from app.services.generation_service import GenerationService

NOW = datetime.now(UTC)


class FakeMessages:
    def __init__(self):
        self.rows = []

    async def add(self, conversation_id, role, content, **kw):
        row = {
            "id": uuid4(),
            "conversation_id": conversation_id,
            "role": role,
            "content": content,
            "tool_calls": kw.get("tool_calls"),
            "created_at": NOW,
        }
        self.rows.append(row)
        return row

    async def recent_history(self, conversation_id, limit):
        return []


class FakeConversationRepo:
    async def touch(self, conversation_id):
        pass


class FakeConversations:
    async def require(self, actor, conversation_id):
        return None


class FakeAgent:
    def __init__(self, fail=False):
        self.fail = fail

    async def run(self, actor, conversation_id, history, content):
        if self.fail:
            raise RuntimeError("boom")
        yield {"type": "content", "delta": "Hel"}
        yield {"type": "content", "delta": "lo"}
        yield {
            "type": "done",
            "content": "Hello",
            "model": "m",
            "tokens_used": 5,
            "trace": [
                {"role": "assistant", "content": None, "tool_calls": [{"id": "c1"}]},
                {"role": "tool", "content": "{}", "tool_call_id": "c1", "name": "list_teams"},
            ],
        }


def service(agent):
    messages = FakeMessages()
    return GenerationService(
        conversations=FakeConversations(),
        messages=messages,
        agent=agent,
        conversation_repo=FakeConversationRepo(),
    ), messages


async def test_stream_frames_and_persistence(actor):
    svc, messages = service(FakeAgent())
    frames = [json.loads(f.removeprefix("data: ")) async for f in svc.generate_stream(actor, uuid4(), "hi")]

    assert [f["type"] for f in frames] == ["user_message", "content", "content", "done"]
    assert frames[-1]["message"]["content"] == "Hello"
    assert [r["role"] for r in messages.rows] == ["user", "assistant", "tool", "assistant"]


async def test_a_failed_turn_still_saves_an_honest_reply(actor):
    svc, messages = service(FakeAgent(fail=True))
    result = await svc.generate(actor, uuid4(), "hi")
    assert "couldn't finish" in result.assistant_message.content
    assert [r["role"] for r in messages.rows] == ["user", "assistant"]
