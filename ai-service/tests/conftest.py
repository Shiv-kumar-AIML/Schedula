"""Offline test setup: fixed settings, no real database, API or LLM."""

import os

os.environ.update(
    {
        "ENVIRONMENT": "test",
        "API_GATEWAY_URL": "http://api.test",
        "DATABASE_URL": "postgresql://postgres:password@127.0.0.1:1/unused",
        "INTERNAL_SERVICE_KEY": "test-internal-service-key-0123456789abcdef",
        "OPENAI_API_KEY": "",
    }
)

import pytest  # noqa: E402

from app.core.security import Actor  # noqa: E402

USER_ID = "11111111-1111-4111-8111-111111111111"
ORG_ID = "22222222-2222-4222-8222-222222222222"
INTERNAL_KEY = os.environ["INTERNAL_SERVICE_KEY"]


@pytest.fixture
def actor() -> Actor:
    return Actor(user_id=USER_ID, organization_id=ORG_ID)


@pytest.fixture
def gateway_headers() -> dict[str, str]:
    """What the API gateway sends on every internal call."""
    return {"X-Internal-Service-Key": INTERNAL_KEY, "X-User-Id": USER_ID, "X-Organization-Id": ORG_ID}
