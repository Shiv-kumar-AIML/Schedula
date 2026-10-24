"""FastAPI dependency providers (overridden in tests via app.dependency_overrides)."""

from app.services.conversation_service import ConversationService
from app.services.generation_service import GenerationService


def get_conversation_service() -> ConversationService:
    return ConversationService()


def get_generation_service() -> GenerationService:
    return GenerationService()
