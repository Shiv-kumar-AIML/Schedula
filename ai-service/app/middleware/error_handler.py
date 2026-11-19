"""Request-id propagation and centralized, safe error responses."""

import time
import uuid
from collections.abc import Awaitable, Callable

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.core.exceptions import DatabaseUnavailableError, LLMUnavailableError, NotFoundError
from app.core.logging import get_logger, request_id_ctx_var

logger = get_logger(__name__)


class RequestIDMiddleware(BaseHTTPMiddleware):
    """Reuse the gateway's X-Request-ID (or mint one) so one request is traceable across services."""

    async def dispatch(
        self, request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        request_id = request.headers.get("X-Request-ID") or str(uuid.uuid4())
        token = request_id_ctx_var.set(request_id)
        started = time.perf_counter()
        try:
            response = await call_next(request)
            response.headers["X-Request-ID"] = request_id
            logger.info(
                "%s %s -> %s (%.0fms)",
                request.method,
                request.url.path,
                response.status_code,
                (time.perf_counter() - started) * 1000,
            )
            return response
        finally:
            request_id_ctx_var.reset(token)


def _body(status_code: int, message: object, **extra: object) -> dict[str, object]:
    return {
        "status": "fail" if status_code < 500 else "error",
        "statusCode": status_code,
        "message": message,
        **extra,
    }


def register_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(RequestValidationError)
    async def _validation(_: Request, exc: RequestValidationError) -> JSONResponse:
        errors = [
            {"field": " -> ".join(str(p) for p in e.get("loc", [])), "message": e.get("msg")}
            for e in exc.errors()
        ]
        return JSONResponse(status_code=422, content=_body(422, "Validation error", errors=errors))

    @app.exception_handler(HTTPException)
    async def _http(_: Request, exc: HTTPException) -> JSONResponse:
        return JSONResponse(status_code=exc.status_code, content=_body(exc.status_code, exc.detail))

    @app.exception_handler(NotFoundError)
    async def _not_found(_: Request, exc: NotFoundError) -> JSONResponse:
        return JSONResponse(status_code=404, content=_body(404, str(exc) or "Not found"))

    @app.exception_handler(DatabaseUnavailableError)
    async def _db(_: Request, __: DatabaseUnavailableError) -> JSONResponse:
        return JSONResponse(status_code=503, content=_body(503, "Database is unavailable"))

    @app.exception_handler(LLMUnavailableError)
    async def _llm(_: Request, __: LLMUnavailableError) -> JSONResponse:
        return JSONResponse(status_code=503, content=_body(503, "Pimon is unavailable right now"))

    @app.exception_handler(Exception)
    async def _unhandled(_: Request, exc: Exception) -> JSONResponse:
        logger.exception("Unhandled error: %s", type(exc).__name__)
        return JSONResponse(status_code=500, content=_body(500, "Internal server error"))
