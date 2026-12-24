"""Optional vectors for meeting documents (D44). Everything works without them: the API always
has keyword search. A provider failure here never fails an upload or a question — it returns
None and the API falls back to keywords."""

import asyncio
from typing import Literal

from app.core.config import get_settings
from app.core.logging import get_logger
from app.services.llm_client import _get_client

logger = get_logger(__name__)

BATCH = 32


async def embed(
    texts: list[str], kind: Literal["passage", "query"]
) -> tuple[list[list[float]] | None, str | None]:
    """(vectors, model) — or (None, None) when no model is set or the provider failed."""
    settings = get_settings()
    model = settings.EMBEDDING_MODEL
    if not model or not texts:
        return None, None
    extra = {"input_type": kind, "truncate": "END"} if settings.EMBEDDING_INPUT_TYPE else None
    vectors: list[list[float]] = []
    try:
        client = _get_client()
        for start in range(0, len(texts), BATCH):
            response = await asyncio.wait_for(
                client.embeddings.create(
                    model=model, input=texts[start : start + BATCH], encoding_format="float", extra_body=extra
                ),
                timeout=settings.EMBEDDING_TIMEOUT_SECONDS,
            )
            vectors.extend(item.embedding for item in sorted(response.data, key=lambda d: d.index))
    except Exception as exc:  # any provider problem → keyword search only
        logger.warning("Embedding with %s failed (%s); keyword search only", model, type(exc).__name__)
        return None, None
    if len(vectors) != len(texts):
        return None, None
    return vectors, model
