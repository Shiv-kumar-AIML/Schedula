import httpx
import openai
import pytest

from app.core.config import get_settings
from app.core.exceptions import LLMUnavailableError
from app.services import llm_client
from app.services.llm_client import LLMClient, LLMResult, models_to_try, provider_extra_body


def test_nothing_extra_is_sent_unless_configured(monkeypatch):
    monkeypatch.setattr(get_settings(), "LLM_ENABLE_THINKING", None)
    assert provider_extra_body() is None


def test_thinking_off_for_nemotron(monkeypatch):
    monkeypatch.setattr(get_settings(), "LLM_ENABLE_THINKING", False)
    assert provider_extra_body() == {"chat_template_kwargs": {"enable_thinking": False}}


def test_thinking_on_carries_a_budget(monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "LLM_ENABLE_THINKING", True)
    monkeypatch.setattr(s, "LLM_REASONING_BUDGET", 2048)
    assert provider_extra_body() == {
        "chat_template_kwargs": {"enable_thinking": True},
        "reasoning_budget": 2048,
    }


# --- fallback model -------------------------------------------------------------------------


class _FakeCompletions:
    """Fails for the models in `broken`, otherwise returns an empty stream."""

    def __init__(self, broken: set[str]):
        self.broken = broken
        self.calls: list[str] = []

    async def create(self, *, model, **_):
        self.calls.append(model)
        if model in self.broken:
            raise openai.APIConnectionError(request=httpx.Request("POST", "http://llm.test"))

        async def empty():
            if False:
                yield None

        return empty()


def _use_fake(monkeypatch, broken: set[str]) -> _FakeCompletions:
    fake = _FakeCompletions(broken)
    client = type("C", (), {"chat": type("Chat", (), {"completions": fake})()})()
    monkeypatch.setattr(llm_client, "_get_client", lambda: client)
    monkeypatch.setattr(llm_client, "_primary_down_until", 0.0)
    s = get_settings()
    monkeypatch.setattr(s, "OPENAI_MODEL", "main")
    monkeypatch.setattr(s, "OPENAI_FALLBACK_MODEL", "backup")
    monkeypatch.setattr(s, "LLM_FALLBACK_COOLDOWN_SECONDS", 300.0)
    return fake


async def _run() -> LLMResult:
    results = [item async for item in LLMClient().stream([{"role": "user", "content": "hi"}], [])]
    assert isinstance(results[-1], LLMResult)
    return results[-1]


def test_no_fallback_configured_means_one_model(monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "OPENAI_FALLBACK_MODEL", None)
    assert models_to_try() == [s.OPENAI_MODEL]


@pytest.mark.asyncio
async def test_main_model_failure_falls_back(monkeypatch):
    fake = _use_fake(monkeypatch, broken={"main"})
    await _run()
    assert fake.calls == ["main", "backup"]


@pytest.mark.asyncio
async def test_main_model_is_skipped_while_cooling_down(monkeypatch):
    fake = _use_fake(monkeypatch, broken={"main"})
    await _run()
    await _run()
    # The second turn goes straight to the fallback.
    assert fake.calls == ["main", "backup", "backup"]


@pytest.mark.asyncio
async def test_main_model_back_after_cooldown(monkeypatch):
    fake = _use_fake(monkeypatch, broken={"main"})
    await _run()
    monkeypatch.setattr(llm_client, "_primary_down_until", 0.0)  # cooldown over
    fake.broken.clear()
    await _run()
    assert fake.calls[-1] == "main"


@pytest.mark.asyncio
async def test_both_models_failing_is_unavailable(monkeypatch):
    _use_fake(monkeypatch, broken={"main", "backup"})
    with pytest.raises(LLMUnavailableError):
        await _run()


async def test_main_model_fails_again_after_cooldown_falls_back_again(monkeypatch):
    fake = _use_fake(monkeypatch, broken={"main"})
    await _run()  # main fails → backup, main paused
    await _run()  # paused → backup only
    monkeypatch.setattr(llm_client, "_primary_down_until", 0.0)  # pause over
    await _run()  # main tried again, still broken → backup, paused again
    await _run()  # paused → backup only
    assert fake.calls == ["main", "backup", "backup", "main", "backup", "backup"]


def test_only_model_outages_bench_the_main_model():
    from app.services.llm_client import model_is_down

    req = httpx.Request("POST", "http://llm.test")
    status = lambda code, text="": openai.APIStatusError(  # noqa: E731
        text or "error", response=httpx.Response(code, request=req), body=None
    )
    assert model_is_down(openai.APIConnectionError(request=req))
    assert model_is_down(status(503))
    assert model_is_down(status(400, "DEGRADED function cannot be invoked"))
    # A bad or oversized request, or our own key, says nothing about the model.
    assert not model_is_down(status(400, "context length exceeded"))
    assert not model_is_down(status(401))
    assert not model_is_down(ValueError("boom"))


class _BreaksMidStream(_FakeCompletions):
    """The main model accepts the request, then the stream breaks — after `text` if given."""

    def __init__(self, text: str | None):
        super().__init__(broken=set())
        self.text = text

    async def create(self, *, model, **_):
        self.calls.append(model)
        text = self.text

        def chunk(content):
            delta = type("D", (), {"content": content, "tool_calls": None})()
            choice = type("Ch", (), {"delta": delta})()
            return type("K", (), {"model": model, "usage": None, "choices": [choice]})()

        async def stream():
            if model == "main":
                if text:
                    yield chunk(text)
                raise openai.APITimeoutError(request=httpx.Request("POST", "http://llm.test"))
            yield chunk("from backup")

        return stream()


@pytest.mark.asyncio
async def test_a_stream_that_breaks_before_any_text_falls_back(monkeypatch):
    _use_fake(monkeypatch, broken=set())
    fake = _BreaksMidStream(text=None)
    client = type("C", (), {"chat": type("Chat", (), {"completions": fake})()})()
    monkeypatch.setattr(llm_client, "_get_client", lambda: client)
    result = await _run()
    assert fake.calls == ["main", "backup"] and result.content == "from backup"
    assert models_to_try() == ["backup", "main"]  # the main model is cooling down


@pytest.mark.asyncio
async def test_a_stream_that_breaks_mid_reply_is_unavailable_not_mixed(monkeypatch):
    from app.core.exceptions import LLMUnavailableError

    _use_fake(monkeypatch, broken=set())
    fake = _BreaksMidStream(text="Half a rep")
    client = type("C", (), {"chat": type("Chat", (), {"completions": fake})()})()
    monkeypatch.setattr(llm_client, "_get_client", lambda: client)
    with pytest.raises(LLMUnavailableError):
        await _run()
    assert fake.calls == ["main"]
