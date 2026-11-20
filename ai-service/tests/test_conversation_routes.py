from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi.testclient import TestClient

from app.api.dependencies import get_conversation_service, get_generation_service
from app.core.exceptions import NotFoundError
from app.main import app
from app.schemas.conversation import ConversationResponse
from app.schemas.message import GenerateResponse, MessageResponse
from tests.conftest import ORG_ID, USER_ID

NOW = datetime.now(UTC)
CONVERSATION_ID = uuid4()


class FakeConversationService:
    def __init__(self):
        self.actors = []

    async def create(self, actor, payload):
        self.actors.append(actor)
        return ConversationResponse(
            id=CONVERSATION_ID, title=payload.title, status="active", created_at=NOW, updated_at=NOW
        )

    async def list_for(self, actor):
        self.actors.append(actor)
        return []

    async def list_messages(self, actor, conversation_id):
        raise NotFoundError("Conversation not found")

    async def rename(self, actor, conversation_id, payload):
        self.actors.append(actor)
        if conversation_id != CONVERSATION_ID:
            raise NotFoundError("Conversation not found")
        return ConversationResponse(
            id=CONVERSATION_ID, title=payload.title.strip(), status="active", created_at=NOW, updated_at=NOW
        )

    async def delete(self, actor, conversation_id):
        self.actors.append(actor)
        if conversation_id != CONVERSATION_ID:
            raise NotFoundError("Conversation not found")


def _message(role: str, content: str) -> MessageResponse:
    return MessageResponse(
        id=uuid4(), conversation_id=CONVERSATION_ID, role=role, content=content, created_at=NOW
    )


class FakeGenerationService:
    async def generate(self, actor, conversation_id: UUID, content: str):
        return GenerateResponse(
            user_message=_message("user", content), assistant_message=_message("assistant", "Hi")
        )

    async def generate_stream(self, actor, conversation_id, content):
        yield 'data: {"type": "user_message"}\n\n'
        yield 'data: {"type": "done"}\n\n'


fake_conversations = FakeConversationService()
app.dependency_overrides[get_conversation_service] = lambda: fake_conversations
app.dependency_overrides[get_generation_service] = lambda: FakeGenerationService()
client = TestClient(app)


def test_create_is_scoped_to_the_header_identity(gateway_headers):
    res = client.post("/internal/conversations", json={"title": "Plan"}, headers=gateway_headers)
    assert res.status_code == 201
    acting = fake_conversations.actors[-1]
    assert (acting.user_id, acting.organization_id) == (USER_ID, ORG_ID)


def test_body_cannot_name_another_owner(gateway_headers):
    res = client.post(
        "/internal/conversations", json={"title": "x", "user_id": str(uuid4())}, headers=gateway_headers
    )
    assert res.status_code == 422


def test_someone_elses_conversation_reads_as_not_found(gateway_headers):
    res = client.get(f"/internal/conversations/{uuid4()}/messages", headers=gateway_headers)
    assert res.status_code == 404


def test_generate(gateway_headers):
    res = client.post(
        f"/internal/conversations/{CONVERSATION_ID}/generate",
        json={"content": " hello "},
        headers=gateway_headers,
    )
    assert res.status_code == 200
    assert res.json()["user_message"]["content"] == "hello"


def test_generate_stream_is_sse(gateway_headers):
    res = client.post(
        f"/internal/conversations/{CONVERSATION_ID}/generate/stream",
        json={"content": "hi"},
        headers=gateway_headers,
    )
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("text/event-stream")
    assert res.text.count("data: ") == 2


def test_generate_rejects_an_empty_message(gateway_headers):
    res = client.post(
        f"/internal/conversations/{CONVERSATION_ID}/generate", json={"content": ""}, headers=gateway_headers
    )
    assert res.status_code == 422


def test_rename_is_scoped_to_the_header_identity(gateway_headers):
    res = client.patch(
        f"/internal/conversations/{CONVERSATION_ID}", json={"title": " Q4 plan "}, headers=gateway_headers
    )
    assert res.status_code == 200
    assert res.json()["title"] == "Q4 plan"
    acting = fake_conversations.actors[-1]
    assert (acting.user_id, acting.organization_id) == (USER_ID, ORG_ID)


def test_rename_rejects_an_empty_title_and_extra_fields(gateway_headers):
    assert (
        client.patch(
            f"/internal/conversations/{CONVERSATION_ID}", json={"title": ""}, headers=gateway_headers
        ).status_code
        == 422
    )
    res = client.patch(
        f"/internal/conversations/{CONVERSATION_ID}",
        json={"title": "x", "user_id": str(uuid4())},
        headers=gateway_headers,
    )
    assert res.status_code == 422


def test_delete(gateway_headers):
    res = client.delete(f"/internal/conversations/{CONVERSATION_ID}", headers=gateway_headers)
    assert res.status_code == 204


def test_deleting_someone_elses_conversation_reads_as_not_found(gateway_headers):
    assert client.delete(f"/internal/conversations/{uuid4()}", headers=gateway_headers).status_code == 404
    assert (
        client.patch(
            f"/internal/conversations/{uuid4()}", json={"title": "x"}, headers=gateway_headers
        ).status_code
        == 404
    )


def test_delete_needs_the_internal_key():
    assert client.delete(f"/internal/conversations/{CONVERSATION_ID}").status_code == 401
