"""HTTP client Pimon uses to reach the Skedula API gateway.

ai-service owns no business data. Every team, member, meeting or task Pimon reads or
changes goes through the API's own /api/app routes, with:
  - X-Internal-Service-Key — proves the caller is ai-service
  - X-User-Id / X-Organization-Id — the Actor; the API re-runs the SAME membership and
    permission checks it runs for the web app, so Pimon can do exactly what the user can.
  - X-Idempotency-Key on writes — a retried write replays its first result instead of
    running twice (api/src/middleware/idempotency.ts).
"""

import hashlib
import json
import uuid
from typing import Any

import httpx

from app.core.config import get_settings
from app.core.logging import request_id_ctx_var
from app.core.security import Actor

_WRITE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}

# One pooled client for the process: a turn can make several tool calls, and each would
# otherwise pay for a fresh TCP handshake.
_http_client: httpx.AsyncClient | None = None


def get_http_client() -> httpx.AsyncClient:
    global _http_client
    if _http_client is None:
        _http_client = httpx.AsyncClient(timeout=10.0)
    return _http_client


async def close_http_client() -> None:
    global _http_client
    if _http_client is not None:
        await _http_client.aclose()
        _http_client = None


class BusinessApiError(Exception):
    """The API answered 4xx/5xx. `str(error)` is the API's OWN message, so the model learns
    why (e.g. "You do not have permission to do this.") instead of guessing."""

    def __init__(self, message: str, status_code: int, body: Any = None) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.body = body


def _api_error_message(response: httpx.Response) -> str:
    try:
        body = response.json()
    except Exception:
        body = None
    if isinstance(body, dict):
        for candidate in (body.get("message"), body.get("error")):
            if isinstance(candidate, str) and candidate.strip():
                return candidate.strip()
    return f"The request failed ({response.status_code} {response.reason_phrase or 'error'})."


class BusinessClient:
    """One instance per chat turn (AgentService builds a fresh one each turn)."""

    def __init__(
        self,
        actor: Actor,
        conversation_id: str | None = None,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        settings = get_settings()
        self.actor = actor
        self.conversation_id = conversation_id
        # Scopes idempotency keys to this turn: the model re-issuing the same write after a
        # lost response is replayed, while a deliberate repeat in a later turn really runs.
        self._turn_id = uuid.uuid4().hex
        self._http = http_client
        self.base_url = settings.API_GATEWAY_URL.rstrip("/") + "/api/app"
        self.headers = {
            "Content-Type": "application/json",
            "X-Internal-Service-Key": settings.INTERNAL_SERVICE_KEY.get_secret_value(),
            "X-User-Id": actor.user_id,
            "X-Organization-Id": actor.organization_id,
        }

    def idempotency_key(self, method: str, endpoint: str, body: Any) -> str | None:
        """Same conversation + turn + method + endpoint + body → same key."""
        if method not in _WRITE_METHODS or not self.conversation_id:
            return None
        body_repr = json.dumps(body, sort_keys=True) if body is not None else ""
        raw = f"{self.conversation_id}:{self._turn_id}:{method}:{endpoint}:{body_repr}"
        return hashlib.sha256(raw.encode()).hexdigest()

    async def request(
        self, method: str, endpoint: str, *, params: dict[str, Any] | None = None, json_body: Any = None
    ) -> Any:
        headers = dict(self.headers)
        headers["X-Request-ID"] = request_id_ctx_var.get()
        key = self.idempotency_key(method, endpoint, json_body)
        if key:
            headers["X-Idempotency-Key"] = key

        client = self._http or get_http_client()
        response = await client.request(
            method, f"{self.base_url}{endpoint}", headers=headers, params=params, json=json_body
        )
        if response.status_code >= 400:
            try:
                body = response.json()
            except Exception:
                body = None
            raise BusinessApiError(_api_error_message(response), response.status_code, body)
        return response.json()

    # ── Identity ────────────────────────────────────────────────────────────

    async def get_me(self) -> dict[str, Any]:
        return await self.request("GET", "/auth/me")

    # ── Teams & people ──────────────────────────────────────────────────────

    async def list_teams(self, mine: bool = False) -> dict[str, Any]:
        return await self.request("GET", "/teams", params={"mine": "true"} if mine else None)

    async def get_team(self, team_id: str) -> dict[str, Any]:
        # team_id is a validated UUID (tools/team_tools.py) before it reaches a URL.
        return await self.request("GET", f"/teams/{team_id}")

    async def list_members(self, query: str | None = None) -> dict[str, Any]:
        return await self.request("GET", "/members", params={"q": query} if query else None)

    # ── Company: employees, org chart, departments (reads only) ─────────────

    async def list_employees(self, query: str | None = None, needs_review: bool = False) -> dict[str, Any]:
        # Job facts only: the API never returns personal details in the directory.
        params: dict[str, str] = {}
        if query:
            params["q"] = query
        if needs_review:
            params["needsReview"] = "true"
        return await self.request("GET", "/employees", params=params or None)

    async def list_departments(self) -> dict[str, Any]:
        return await self.request("GET", "/company/departments")

    async def list_locations(self) -> dict[str, Any]:
        return await self.request("GET", "/company/locations")

    # ── Tasks (reads only; changes go through approvals) ────────────────────

    async def list_tasks(self, view: str, status: str) -> dict[str, Any]:
        return await self.request("GET", "/tasks", params={"view": view, "status": status})

    # ── Leave (reads only; applying goes through approvals) ─────────────────

    async def leave_balances(self) -> dict[str, Any]:
        return await self.request("GET", "/leave/balances")

    async def leave_types(self) -> dict[str, Any]:
        return await self.request("GET", "/leave/types")

    async def list_leave_requests(self, view: str) -> dict[str, Any]:
        return await self.request("GET", "/leave/requests", params={"view": view})

    async def list_meetings(self, when: str) -> dict[str, Any]:
        return await self.request("GET", "/meetings", params={"when": when})

    # ── People & calendar (reads only; times come back in UTC ISO) ──────────

    async def resolve_people(self, names: list[str]) -> dict[str, Any]:
        return await self.request("GET", "/people/resolve", params={"names": ",".join(names)})

    async def create_approval(self, action: str, payload: dict[str, Any]) -> dict[str, Any]:
        # A proposal only: the API validates and stores it; the person confirms it in the app.
        body = {"action": action, "conversationId": self.conversation_id, "payload": payload}
        return await self.request("POST", "/approvals", json_body=body)

    async def my_events(self, date_from: str, date_to: str) -> dict[str, Any]:
        # Always the acting user's own calendar: the API has no way to ask for someone else's.
        return await self.request("GET", "/calendar/events", params={"from": date_from, "to": date_to})

    async def availability(self, user_ids: list[str], date_from: str, date_to: str) -> dict[str, Any]:
        body = {"userIds": user_ids, "from": date_from, "to": date_to}
        return await self.request("POST", "/calendar/availability", json_body=body)

    async def meeting_slots(
        self,
        attendee_ids: list[str],
        optional_ids: list[str],
        duration_min: int,
        date_from: str,
        date_to: str,
    ) -> dict[str, Any]:
        body = {
            "attendeeIds": attendee_ids,
            "optionalIds": optional_ids,
            "durationMin": duration_min,
            "from": date_from,
            "to": date_to,
        }
        return await self.request("POST", "/calendar/slots", json_body=body)
