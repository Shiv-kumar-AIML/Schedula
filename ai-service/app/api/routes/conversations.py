"""Pimon conversations — called only by the API gateway (api/src/routes/app/ai.ts).

Every route requires the internal key, and every route is scoped to the Actor from
X-User-Id + X-Organization-Id. No route accepts a user or organization id in its path,
query or body, so there is nothing a caller could tamper with to reach another tenant.
"""

from uuid import UUID

from fastapi import APIRouter, Depends, Response, status
from fastapi.responses import StreamingResponse

from app.api.dependencies import get_conversation_service, get_generation_service
from app.core.security import Actor, get_actor, verify_internal_key
from app.schemas.conversation import ConversationCreate, ConversationResponse, ConversationUpdate
from app.schemas.message import GenerateRequest, GenerateResponse, MessageResponse
from app.services.conversation_service import ConversationService
from app.services.generation_service import GenerationService

router = APIRouter(
    prefix="/internal/conversations",
    tags=["Internal — Pimon conversations"],
    dependencies=[Depends(verify_internal_key)],
)


@router.post("", response_model=ConversationResponse, status_code=status.HTTP_201_CREATED)
async def create_conversation(
    payload: ConversationCreate,
    actor: Actor = Depends(get_actor),
    service: ConversationService = Depends(get_conversation_service),
) -> ConversationResponse:
    return await service.create(actor, payload)


@router.get("", response_model=list[ConversationResponse])
async def list_conversations(
    actor: Actor = Depends(get_actor),
    service: ConversationService = Depends(get_conversation_service),
) -> list[ConversationResponse]:
    return await service.list_for(actor)


@router.patch("/{conversation_id}", response_model=ConversationResponse)
async def rename_conversation(
    conversation_id: UUID,
    payload: ConversationUpdate,
    actor: Actor = Depends(get_actor),
    service: ConversationService = Depends(get_conversation_service),
) -> ConversationResponse:
    return await service.rename(actor, conversation_id, payload)


@router.delete("/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_conversation(
    conversation_id: UUID,
    actor: Actor = Depends(get_actor),
    service: ConversationService = Depends(get_conversation_service),
) -> Response:
    await service.delete(actor, conversation_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{conversation_id}/messages", response_model=list[MessageResponse])
async def list_messages(
    conversation_id: UUID,
    actor: Actor = Depends(get_actor),
    service: ConversationService = Depends(get_conversation_service),
) -> list[MessageResponse]:
    return await service.list_messages(actor, conversation_id)


@router.post("/{conversation_id}/generate", response_model=GenerateResponse)
async def generate(
    conversation_id: UUID,
    payload: GenerateRequest,
    actor: Actor = Depends(get_actor),
    service: GenerationService = Depends(get_generation_service),
) -> GenerateResponse:
    return await service.generate(actor, conversation_id, payload.content.strip())


@router.post("/{conversation_id}/generate/stream")
async def generate_stream(
    conversation_id: UUID,
    payload: GenerateRequest,
    actor: Actor = Depends(get_actor),
    service: GenerationService = Depends(get_generation_service),
) -> StreamingResponse:
    stream = service.generate_stream(actor, conversation_id, payload.content.strip())
    # Pull the first frame now so ownership/DB errors become a normal error response
    # instead of a broken 200 stream.
    first = await anext(stream)

    async def frames():  # type: ignore[no-untyped-def]
        yield first
        async for frame in stream:
            yield frame

    return StreamingResponse(
        frames(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
