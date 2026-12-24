"""Pimon in meetings (D44, docs/08) — called only by the API gateway.

ai-service never sees a meeting's tables: the API sends a document's bytes to be read, a
question to be turned into search words, and the sources it found (already limited to what the
asker may see) to be answered from. Nothing here stores anything. Like every /internal route,
these need the internal key and the acting identity, and take no user or organization id.
"""

import asyncio
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from app.core.security import Actor, get_actor, verify_internal_key
from app.services import embeddings, meeting_answer
from app.services.document_reader import MAX_BYTES, UnreadableDocument, read_document

router = APIRouter(
    prefix="/internal", tags=["Internal — meetings"], dependencies=[Depends(verify_internal_key)]
)

READ_TIMEOUT_SECONDS = 90


class PassageOut(BaseModel):
    ordinal: int
    page: int | None
    text: str
    embedding: list[float] | None = None


class ReadResponse(BaseModel):
    pages: int | None
    passages: list[PassageOut]
    embeddingModel: str | None = None


@router.post("/documents/read", response_model=ReadResponse)
async def read(
    request: Request,
    kind: Annotated[Literal["pdf", "docx", "pptx", "text"], Query()],
    _actor: Actor = Depends(get_actor),
) -> ReadResponse:
    """The file's bytes (application/octet-stream) → page-tagged passages, with vectors when an
    embedding model is set. 422 {code, message} when the file can't be read."""
    data = bytearray()
    async for part in request.stream():
        data.extend(part)
        if len(data) > MAX_BYTES:
            raise HTTPException(
                status_code=413, detail={"code": "TOO_BIG", "message": "Files can be up to 20 MB."}
            )
    try:
        result = await asyncio.wait_for(
            asyncio.to_thread(read_document, bytes(data), kind), timeout=READ_TIMEOUT_SECONDS
        )
    except UnreadableDocument as exc:
        raise HTTPException(status_code=422, detail={"code": exc.code, "message": exc.message}) from exc
    except TimeoutError as exc:
        raise HTTPException(
            status_code=422, detail={"code": "TOO_SLOW", "message": "Reading this file took too long."}
        ) from exc
    vectors, model = await embeddings.embed([p.text for p in result.passages], "passage")
    return ReadResponse(
        pages=result.pages,
        passages=[
            PassageOut(ordinal=p.ordinal, page=p.page, text=p.text, embedding=vectors[i] if vectors else None)
            for i, p in enumerate(result.passages)
        ],
        embeddingModel=model,
    )


class QueryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question: str = Field(min_length=1, max_length=500)


class QueryResponse(BaseModel):
    terms: list[str]
    embedding: list[float] | None = None
    embeddingModel: str | None = None


@router.post("/meetings/query", response_model=QueryResponse)
async def query(payload: QueryRequest, _actor: Actor = Depends(get_actor)) -> QueryResponse:
    """Search words for a question (any language → English keywords too), plus its vector."""
    terms, (vectors, model) = await asyncio.gather(
        meeting_answer.search_terms(payload.question), embeddings.embed([payload.question], "query")
    )
    return QueryResponse(terms=terms, embedding=vectors[0] if vectors else None, embeddingModel=model)


class SourceIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    n: int = Field(ge=1, le=100)
    label: str = Field(min_length=1, max_length=300)
    text: str = Field(min_length=1, max_length=8000)


class AnswerRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question: str = Field(min_length=1, max_length=500)
    company: str = Field(default="", max_length=200)
    sources: list[SourceIn] = Field(default_factory=list, max_length=12)


class AnswerResponse(BaseModel):
    answer: str
    cited: list[int]
    found: bool
    model: str | None = None


@router.post("/meetings/answer", response_model=AnswerResponse)
async def answer(payload: AnswerRequest, _actor: Actor = Depends(get_actor)) -> AnswerResponse:
    """An answer from the given sources only, with checked [n] citations."""
    if len({s.n for s in payload.sources}) != len(payload.sources):
        raise HTTPException(status_code=422, detail="Source numbers must be unique")
    result = await meeting_answer.answer(
        payload.question,
        payload.company,
        [meeting_answer.Source(n=s.n, label=s.label, text=s.text) for s in payload.sources],
    )
    return AnswerResponse(answer=result.text, cited=result.cited, found=result.found, model=result.model)
