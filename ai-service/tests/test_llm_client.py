from app.core.config import get_settings
from app.services.llm_client import provider_extra_body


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
