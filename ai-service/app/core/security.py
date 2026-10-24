"""Internal-service authentication and the acting identity.

Every /internal route is called only by the API gateway. It proves itself with
X-Internal-Service-Key and names who it is acting for with X-User-Id + X-Organization-Id,
which it always takes from the authenticated session. Repositories scope every query to
that Actor, and the same headers go back to the API on every tool call — so Pimon can
never see or touch more than the user could in the web app.
"""

import hmac
import uuid
from dataclasses import dataclass
from typing import Annotated

from fastapi import Header, HTTPException, status

from app.core.config import get_settings


@dataclass(frozen=True)
class Actor:
    """The user Pimon is working for, inside one organization."""

    user_id: str
    organization_id: str


async def verify_internal_key(
    x_internal_service_key: Annotated[str | None, Header(alias="X-Internal-Service-Key")] = None,
) -> None:
    """Reject any caller that is not the API gateway (constant-time comparison)."""
    if not x_internal_service_key:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing internal service key")
    expected = get_settings().INTERNAL_SERVICE_KEY.get_secret_value()
    if not hmac.compare_digest(x_internal_service_key.encode(), expected.encode()):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid internal service key")


def _is_uuid(value: str) -> bool:
    try:
        uuid.UUID(value)
    except ValueError:
        return False
    return True


async def get_actor(
    x_user_id: Annotated[str | None, Header(alias="X-User-Id")] = None,
    x_organization_id: Annotated[str | None, Header(alias="X-Organization-Id")] = None,
) -> Actor:
    """The acting user + organization. Fails closed: a request that doesn't name both
    cannot be scoped, so it is refused rather than served unscoped."""
    if not x_user_id or not x_organization_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="X-User-Id and X-Organization-Id headers are required",
        )
    if not _is_uuid(x_user_id) or not _is_uuid(x_organization_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid acting identity")
    return Actor(user_id=x_user_id, organization_id=x_organization_id)
