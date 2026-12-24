"""Centralized application configuration powered by Pydantic Settings."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent.parent.parent


class Settings(BaseSettings):
    """Application settings bound to environment variables (and ai-service/.env)."""

    model_config = SettingsConfigDict(
        env_file=(BASE_DIR / ".env", ".env"), env_file_encoding="utf-8", extra="ignore"
    )

    ENVIRONMENT: Literal["development", "staging", "production", "test"] = "development"
    HOST: str = "127.0.0.1"
    PORT: int = Field(default=8000, ge=1, le=65535)
    LOG_LEVEL: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] = "INFO"

    # The Express API — the only place business data comes from (see services/business_client.py).
    API_GATEWAY_URL: str = Field(..., description="Base URL of the Skedula API gateway")
    DATABASE_URL: SecretStr = Field(..., description="PostgreSQL URI (ai_* tables only)")
    INTERNAL_SERVICE_KEY: SecretStr = Field(..., description="Secret shared with the API gateway")

    # LLM — any OpenAI-compatible endpoint (OpenAI itself, NVIDIA NIM, …).
    OPENAI_API_KEY: SecretStr | None = None
    OPENAI_BASE_URL: str | None = Field(
        default=None, description="Unset = api.openai.com; e.g. https://integrate.api.nvidia.com/v1"
    )
    OPENAI_MODEL: str = "gpt-4.1-mini"
    # Used when the main model's request fails (e.g. NVIDIA "DEGRADED function cannot be
    # invoked", rate limit, 5xx, timeout). After a failure the main model is skipped for
    # LLM_FALLBACK_COOLDOWN_SECONDS, so every turn doesn't pay for a failed call first.
    OPENAI_FALLBACK_MODEL: str | None = None
    LLM_FALLBACK_COOLDOWN_SECONDS: float = Field(default=300.0, ge=0.0, le=3600.0)
    # Reasoning ("thinking") for models that support it via chat_template_kwargs (NVIDIA
    # Nemotron). Unset = send nothing (OpenAI rejects the unknown field). Off is ~5x faster.
    LLM_ENABLE_THINKING: bool | None = None
    LLM_REASONING_BUDGET: int = Field(default=1024, ge=128, le=16384)
    LLM_TIMEOUT_SECONDS: float = Field(default=30.0, ge=1.0, le=120.0)
    LLM_TEMPERATURE: float = Field(default=0.2, ge=0.0, le=2.0)
    LLM_MAX_OUTPUT_TOKENS: int = Field(default=1024, ge=128, le=16384)

    # Meeting documents (D44, docs/08). Unset EMBEDDING_MODEL = keyword search only; set it to an
    # embedding model on the same OpenAI-compatible endpoint (e.g. nvidia/nemotron-3.5-embed-1b)
    # to add vector search. EMBEDDING_INPUT_TYPE sends NVIDIA's passage/query `input_type` field.
    EMBEDDING_MODEL: str | None = None
    EMBEDDING_INPUT_TYPE: bool = True
    EMBEDDING_TIMEOUT_SECONDS: float = Field(default=20.0, ge=1.0, le=120.0)

    # Agent loop
    MAX_HISTORY_MESSAGES: int = Field(
        default=12, ge=1, le=100, description="Past user/assistant turns sent to the model as raw history"
    )
    MAX_TOOL_ROUNDS: int = Field(
        default=5,
        ge=1,
        le=20,
        description="Model↔tool round trips allowed in one turn before Pimon must answer",
    )


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
