"""LLM provider adapter. Everything provider-specific stays in this file so the provider
can be swapped (blueprint §2.2 "provider flexibility")."""

import json
import logging
import time
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any

from openai import (
    APIConnectionError,
    APIStatusError,
    APITimeoutError,
    AsyncOpenAI,
    RateLimitError,
)

from app.core.config import get_settings
from app.core.exceptions import LLMUnavailableError


@dataclass
class ToolCall:
    id: str
    name: str
    arguments: str  # raw JSON text from the model — untrusted until validated


@dataclass
class LLMResult:
    content: str
    tool_calls: list[ToolCall] = field(default_factory=list)
    model: str | None = None
    tokens_used: int | None = None


@dataclass
class ContentDelta:
    delta: str


logger = logging.getLogger(__name__)

_client: AsyncOpenAI | None = None
# monotonic time until which the main model is skipped in favour of the fallback.
_primary_down_until = 0.0


def _get_client() -> AsyncOpenAI:
    global _client
    settings = get_settings()
    if settings.OPENAI_API_KEY is None or not settings.OPENAI_API_KEY.get_secret_value():
        raise LLMUnavailableError("OPENAI_API_KEY is not configured")
    if _client is None:
        _client = AsyncOpenAI(
            api_key=settings.OPENAI_API_KEY.get_secret_value(),
            base_url=settings.OPENAI_BASE_URL or None,
            timeout=settings.LLM_TIMEOUT_SECONDS,
            # With a fallback model, a failing main model should hand over at once, not after the
            # SDK's own retries (2 × timeout); without one, keep a retry.
            max_retries=0 if settings.OPENAI_FALLBACK_MODEL else 2,
        )
    return _client


def provider_extra_body() -> dict[str, Any] | None:
    """Provider-specific request fields. Only sent when explicitly configured, because
    api.openai.com rejects fields it doesn't know."""
    settings = get_settings()
    if settings.LLM_ENABLE_THINKING is None:
        return None
    extra: dict[str, Any] = {"chat_template_kwargs": {"enable_thinking": settings.LLM_ENABLE_THINKING}}
    if settings.LLM_ENABLE_THINKING:
        extra["reasoning_budget"] = settings.LLM_REASONING_BUDGET
    return extra


def models_to_try() -> list[str]:
    """The models to call, in order: the main model, then the fallback (if configured). While
    the main model is cooling down after a failure, the fallback goes first."""
    settings = get_settings()
    primary, fallback = settings.OPENAI_MODEL, settings.OPENAI_FALLBACK_MODEL
    if not fallback or fallback == primary:
        return [primary]
    if time.monotonic() < _primary_down_until:
        return [fallback, primary]
    return [primary, fallback]


def _mark_primary(ok: bool) -> None:
    global _primary_down_until
    settings = get_settings()
    _primary_down_until = 0.0 if ok else time.monotonic() + settings.LLM_FALLBACK_COOLDOWN_SECONDS


def model_is_down(exc: Exception) -> bool:
    """A failure that says the MODEL is unavailable (worth a cooldown for every user), as opposed
    to one about this request (too large, invalid) or our key — those don't bench the main model."""
    if isinstance(exc, (APIConnectionError, APITimeoutError, RateLimitError)):
        return True
    if isinstance(exc, APIStatusError):
        # NVIDIA NIM answers a degraded model with 400 "DEGRADED function cannot be invoked".
        return exc.status_code >= 500 or exc.status_code == 404 or "degraded" in str(exc).lower()
    return False


class _StreamFailed(Exception):
    """The stream broke after text had already reached the person."""


class LLMClient:
    async def stream(
        self, messages: list[dict[str, Any]], tools: list[dict[str, Any]], *, require_tool: bool = False
    ) -> AsyncIterator[ContentDelta | LLMResult]:
        """Yields ContentDelta as text arrives, then exactly one LLMResult.

        Each model is tried in turn (models_to_try). A failure before any text streamed — on the
        request or mid-stream — moves on to the next model. Once text has reached the person,
        switching models would repeat or mix the reply, so it raises LLMUnavailableError instead.
        """
        settings = get_settings()
        models = models_to_try()
        has_fallback = len(models) > 1
        last_exc: Exception | None = None
        for model_name in models:
            is_primary = model_name == settings.OPENAI_MODEL
            yielded = False
            try:
                async for event in self._stream_one(model_name, messages, tools, require_tool):
                    if isinstance(event, ContentDelta):
                        yielded = True
                    yield event
            except LLMUnavailableError:
                raise
            except Exception as exc:
                if has_fallback and is_primary and model_is_down(exc):
                    _mark_primary(ok=False)
                if yielded:
                    raise LLMUnavailableError(f"LLM stream broke mid-reply: {type(exc).__name__}") from exc
                last_exc = exc
                if has_fallback:
                    logger.warning(
                        "Model %s failed (%s); trying the next model", model_name, type(exc).__name__
                    )
                continue
            if has_fallback and is_primary:
                _mark_primary(ok=True)
            return
        raise LLMUnavailableError(f"LLM request failed: {type(last_exc).__name__}") from last_exc

    async def _stream_one(
        self, model_name: str, messages: list[dict[str, Any]], tools: list[dict[str, Any]], require_tool: bool
    ) -> AsyncIterator[ContentDelta | LLMResult]:
        settings = get_settings()
        stream = await _get_client().chat.completions.create(
            model=model_name,
            messages=messages,  # type: ignore[arg-type]
            tools=tools or None,  # type: ignore[arg-type]
            tool_choice=("required" if require_tool else "auto") if tools else None,  # type: ignore[arg-type]
            temperature=settings.LLM_TEMPERATURE,
            max_tokens=settings.LLM_MAX_OUTPUT_TOKENS,
            stream=True,
            stream_options={"include_usage": True},
            extra_body=provider_extra_body(),
        )

        content: list[str] = []
        calls: dict[int, dict[str, str]] = {}
        model: str | None = None
        tokens: int | None = None

        async for chunk in stream:
            model = chunk.model or model
            if chunk.usage is not None:
                tokens = chunk.usage.total_tokens
            if not chunk.choices:
                continue
            delta = chunk.choices[0].delta
            if delta.content:
                content.append(delta.content)
                yield ContentDelta(delta.content)
            for position, tc in enumerate(delta.tool_calls or []):
                # Some providers omit the index; fall back to the call's position in the chunk.
                index = tc.index if isinstance(tc.index, int) else position
                slot = calls.setdefault(index, {"id": "", "name": "", "arguments": ""})
                if tc.id:
                    slot["id"] = tc.id
                if tc.function and tc.function.name:
                    slot["name"] += tc.function.name
                if tc.function and tc.function.arguments:
                    slot["arguments"] += tc.function.arguments

        tool_calls = []
        for i in sorted(calls):
            slot = calls[i]
            # An empty id would be rejected when the tool result is sent back.
            tool_calls.append(
                ToolCall(id=slot["id"] or f"call_{i}", name=slot["name"], arguments=slot["arguments"])
            )
        yield LLMResult(content="".join(content), tool_calls=tool_calls, model=model, tokens_used=tokens)


def assistant_tool_call_message(content: str, tool_calls: list[ToolCall]) -> dict[str, Any]:
    """The assistant turn that requested tools, in the provider's message format."""
    return {
        "role": "assistant",
        "content": content or None,
        "tool_calls": [
            {"id": c.id, "type": "function", "function": {"name": c.name, "arguments": c.arguments}}
            for c in tool_calls
        ],
    }


def tool_result_message(call_id: str, result: Any) -> dict[str, Any]:
    return {"role": "tool", "tool_call_id": call_id, "content": json.dumps(result, default=str)}
