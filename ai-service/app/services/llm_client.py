"""LLM provider adapter. Everything provider-specific stays in this file so the provider
can be swapped (blueprint §2.2 "provider flexibility")."""

import json
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any

from openai import AsyncOpenAI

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


_client: AsyncOpenAI | None = None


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


class LLMClient:
    async def stream(
        self, messages: list[dict[str, Any]], tools: list[dict[str, Any]], *, require_tool: bool = False
    ) -> AsyncIterator[ContentDelta | LLMResult]:
        """Yields ContentDelta as text arrives, then exactly one LLMResult."""
        settings = get_settings()
        try:
            stream = await _get_client().chat.completions.create(
                model=settings.OPENAI_MODEL,
                messages=messages,  # type: ignore[arg-type]
                tools=tools or None,  # type: ignore[arg-type]
                tool_choice=("required" if require_tool else "auto") if tools else None,  # type: ignore[arg-type]
                temperature=settings.LLM_TEMPERATURE,
                max_tokens=settings.LLM_MAX_OUTPUT_TOKENS,
                stream=True,
                stream_options={"include_usage": True},
                extra_body=provider_extra_body(),
            )
        except LLMUnavailableError:
            raise
        except Exception as exc:
            raise LLMUnavailableError(f"LLM request failed: {type(exc).__name__}") from exc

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
            for tc in delta.tool_calls or []:
                slot = calls.setdefault(tc.index, {"id": "", "name": "", "arguments": ""})
                if tc.id:
                    slot["id"] = tc.id
                if tc.function and tc.function.name:
                    slot["name"] += tc.function.name
                if tc.function and tc.function.arguments:
                    slot["arguments"] += tc.function.arguments

        yield LLMResult(
            content="".join(content),
            tool_calls=[ToolCall(**calls[i]) for i in sorted(calls)],
            model=model,
            tokens_used=tokens,
        )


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
