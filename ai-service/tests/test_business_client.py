import httpx
import pytest

from app.services.business_client import BusinessApiError, BusinessClient
from tests.conftest import INTERNAL_KEY, ORG_ID, USER_ID


def _client(actor, handler, conversation_id="conv-1"):
    return BusinessClient(
        actor, conversation_id, http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler))
    )


async def test_every_call_carries_the_key_and_the_actor(actor):
    seen = {}

    def handler(request: httpx.Request):
        seen["url"] = str(request.url)
        seen["headers"] = request.headers
        return httpx.Response(200, json={"teams": []})

    await _client(actor, handler).list_teams(mine=True)

    assert seen["url"] == "http://api.test/api/app/teams?mine=true"
    assert seen["headers"]["X-Internal-Service-Key"] == INTERNAL_KEY
    assert seen["headers"]["X-User-Id"] == USER_ID
    assert seen["headers"]["X-Organization-Id"] == ORG_ID
    assert "X-Idempotency-Key" not in seen["headers"]  # reads never carry one


def test_idempotency_key_is_stable_within_a_turn_and_fresh_across_turns(actor):
    a, b = BusinessClient(actor, "conv-1"), BusinessClient(actor, "conv-1")
    key = a.idempotency_key("POST", "/teams", {"name": "x"})
    assert key == a.idempotency_key("POST", "/teams", {"name": "x"})
    assert key != a.idempotency_key("POST", "/teams", {"name": "y"})
    assert key != b.idempotency_key("POST", "/teams", {"name": "x"})
    assert a.idempotency_key("GET", "/teams", None) is None


async def test_api_errors_carry_the_apis_own_message(actor):
    def handler(_):
        return httpx.Response(403, json={"message": "You do not have permission to do this."})

    with pytest.raises(BusinessApiError) as err:
        await _client(actor, handler).get_team("33333333-3333-4333-8333-333333333333")
    assert str(err.value) == "You do not have permission to do this."
    assert err.value.status_code == 403


async def test_search_members_labels_exact_and_partial_matches(actor):
    from app.tools.base import ToolContext
    from app.tools.team_tools import SearchMembersArgs, _search_members

    def handler(_):
        return httpx.Response(
            200,
            json={
                "members": [
                    {"name": "Suraj", "email": "suraj@x.test"},
                    {"name": "Raj", "email": "raj@x.test"},
                ]
            },
        )

    ctx = ToolContext(actor=actor, client=_client(actor, handler))
    out = await _search_members(ctx, SearchMembersArgs(query="Raj"))
    # Someone is called exactly "Raj", so the partial hit (Suraj) is left out.
    assert [(m["name"], m["match"]) for m in out["members"]] == [("Raj", "exact")]

    only_partial = await _search_members(ctx, SearchMembersArgs(query="ura"))
    names = [(m["name"], m["match"]) for m in only_partial["members"]]
    assert names == [("Suraj", "partial"), ("Raj", "partial")]
