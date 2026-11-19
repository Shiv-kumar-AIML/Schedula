"""Internal diagnostics (X-Internal-Service-Key required)."""

from typing import Any

from fastapi import APIRouter, Depends

from app.core.security import verify_internal_key

router = APIRouter(prefix="/internal", tags=["Internal"], dependencies=[Depends(verify_internal_key)])


@router.get("/ping")
async def ping() -> dict[str, Any]:
    """Lets the API gateway verify the shared key end-to-end."""
    return {"status": "ok", "message": "Internal service ping successful"}
