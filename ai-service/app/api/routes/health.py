"""Health endpoints (unauthenticated)."""

from typing import Any

from fastapi import APIRouter, Response, status

from app.db.connection import check_database_ready

router = APIRouter(tags=["Health"])


@router.get("/health")
async def health() -> dict[str, Any]:
    """Liveness: the process is up. Does not touch the database."""
    return {"status": "ok", "service": "skedula-ai-service"}


@router.get("/health/ready")
async def ready(response: Response) -> dict[str, Any]:
    """Readiness: 200 when the database answers, 503 otherwise."""
    if await check_database_ready():
        return {"status": "ready", "database": "connected"}
    response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    return {"status": "not_ready", "database": "disconnected"}
