"""Skedula AI service (Pimon) — FastAPI entry point.

Run it with any of (from ai-service/ or ai-service/app/):
    uv run main.py            uv run python -m app.main
"""

import sys
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from pathlib import Path

# Run as a plain script (`uv run main.py` inside app/), Python only sees app/ itself, so the
# `app` package can't be imported. Put its parent (ai-service/) on the path first.
SERVICE_ROOT = Path(__file__).resolve().parent.parent
if __package__ in (None, "") and str(SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(SERVICE_ROOT))

from fastapi import FastAPI

from app.api.routes import chat, conversations, health, internal, meetings
from app.core.config import get_settings
from app.core.logging import get_logger, setup_logging
from app.db.connection import close_db_pool, init_db_pool
from app.middleware.error_handler import RequestIDMiddleware, register_error_handlers
from app.services.business_client import close_http_client

_LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncGenerator[None]:
    settings = get_settings()
    logger = get_logger(__name__)
    logger.info(
        "Starting Skedula AI service — Pimon (%s, %s:%d)", settings.ENVIRONMENT, settings.HOST, settings.PORT
    )
    if settings.ENVIRONMENT != "development" and settings.HOST in _LOOPBACK_HOSTS:
        # In a container, loopback means only this container can reach the service —
        # the API gateway would get "connection refused".
        logger.warning("Listening on %s outside development: set HOST=0.0.0.0", settings.HOST)

    await init_db_pool()
    yield
    await close_db_pool()
    await close_http_client()
    logger.info("Skedula AI service stopped.")


def create_app() -> FastAPI:
    settings = get_settings()
    setup_logging(settings.LOG_LEVEL)

    # Internal-only service: interactive docs in development only.
    docs = settings.ENVIRONMENT == "development"
    application = FastAPI(
        title="Skedula AI Service — Pimon",
        version="0.1.0",
        lifespan=lifespan,
        docs_url="/docs" if docs else None,
        redoc_url=None,
        openapi_url="/openapi.json" if docs else None,
    )
    application.add_middleware(RequestIDMiddleware)
    register_error_handlers(application)

    application.include_router(health.router)
    application.include_router(internal.router)
    application.include_router(conversations.router)
    application.include_router(meetings.router)
    application.include_router(chat.router)
    return application


app = create_app()


def run() -> None:
    import uvicorn

    s = get_settings()
    dev = s.ENVIRONMENT == "development"
    uvicorn.run(
        "app.main:app",
        host=s.HOST,
        port=s.PORT,
        reload=dev,
        # app_dir makes the reloader's worker find the `app` package whatever folder we started in.
        app_dir=str(SERVICE_ROOT),
        reload_dirs=[str(SERVICE_ROOT / "app")] if dev else None,
    )


if __name__ == "__main__":
    run()
