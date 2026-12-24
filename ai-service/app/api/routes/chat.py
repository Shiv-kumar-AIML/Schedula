"""@Pimon in a team chat (D47) — called only by the API gateway, which decided the asker may
read the chat and posts the reply there. Like every /internal route it needs the internal key and
the acting identity, and takes no user or organization id."""

from fastapi import APIRouter, Depends

from app.core.security import Actor, get_actor, verify_internal_key
from app.schemas.chat import ChatReplyRequest, ChatReplyResponse
from app.services.generation_service import GenerationService

router = APIRouter(prefix="/internal", tags=["Internal — chat"], dependencies=[Depends(verify_internal_key)])


def get_generation_service() -> GenerationService:
    return GenerationService()


@router.post("/chat/reply", response_model=ChatReplyResponse)
async def reply(
    payload: ChatReplyRequest,
    actor: Actor = Depends(get_actor),
    service: GenerationService = Depends(get_generation_service),
) -> ChatReplyResponse:
    """One whole answer (not streamed: everyone in the chat sees it when it's ready)."""
    return await service.reply_in_chat(actor, payload.content, payload.chat)
