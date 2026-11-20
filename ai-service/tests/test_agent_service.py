import json

import httpx
from pydantic import BaseModel

from app.agent.policies import APPROVAL_NOT_AVAILABLE, ActionLevel
from app.services import agent_service
from app.services.agent_service import AgentService, execute_tool
from app.services.business_client import BusinessClient
from app.services.llm_client import ContentDelta, LLMResult, ToolCall
from app.tools.base import Tool, ToolContext
from tests.conftest import ORG_ID, USER_ID


class ScriptedLLM:
    """Plays back one LLMResult per round and records what it was sent."""

    def __init__(self, *rounds: LLMResult):
        self.rounds = list(rounds)
        self.calls: list[tuple[list, list]] = []

    async def stream(self, messages, tools, require_tool=False):
        self.calls.append((list(messages), tools))
        self.required = getattr(self, "required", []) + [require_tool]
        result = self.rounds.pop(0)
        if result.content:
            yield ContentDelta(result.content)
        yield result


def fake_api():
    """An in-memory API gateway that records each request."""
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request):
        requests.append(request)
        if request.url.path == "/api/app/auth/me":
            return httpx.Response(
                200,
                json={
                    "user": {"firstName": "<first>", "timezone": "UTC"},
                    "organization": {"name": "<org>"},
                    "role": "MANAGER",
                },
            )
        if request.url.path == "/api/app/teams":
            return httpx.Response(200, json={"teams": [{"id": "t1", "name": "<team>"}]})
        return httpx.Response(404, json={"message": "Not found"})

    return requests, httpx.AsyncClient(transport=httpx.MockTransport(handler))


async def collect(gen):
    return [event async for event in gen]


async def test_tool_round_trip_goes_through_the_api_as_the_user(actor):
    requests, http = fake_api()
    llm = ScriptedLLM(
        LLMResult(content="", tool_calls=[ToolCall(id="c1", name="list_teams", arguments='{"mine": true}')]),
        LLMResult(content="You are on <team>.", model="m", tokens_used=10),
    )
    agent = AgentService(llm=llm, client_factory=lambda a, cid: BusinessClient(a, cid, http_client=http))

    events = await collect(agent.run(actor, "conv-1", [], "which team am I on?"))

    assert [e["type"] for e in events] == ["tool_start", "tool_end", "content", "done"]
    assert events[-1]["content"] == "You are on <team>."
    team_call = next(r for r in requests if r.url.path == "/api/app/teams")
    assert team_call.headers["X-User-Id"] == USER_ID
    assert team_call.headers["X-Organization-Id"] == ORG_ID
    assert team_call.url.params["mine"] == "true"
    # The tool result reached the model in round 2.
    second_round_messages = llm.calls[1][0]
    assert json.loads(second_round_messages[-1]["content"]) == {"teams": [{"id": "t1", "name": "<team>"}]}


async def test_last_round_offers_no_tools(actor, monkeypatch):
    monkeypatch.setattr(agent_service.get_settings(), "MAX_TOOL_ROUNDS", 1)
    _, http = fake_api()
    llm = ScriptedLLM(
        LLMResult(content="", tool_calls=[ToolCall(id="c1", name="list_teams", arguments="{}")]),
        LLMResult(content="done"),
    )
    agent = AgentService(llm=llm, client_factory=lambda a, cid: BusinessClient(a, cid, http_client=http))
    await collect(agent.run(actor, "conv-1", [], "teams"))
    assert llm.calls[0][1] and llm.calls[1][1] == []


async def test_invalid_arguments_are_returned_to_the_model_not_raised(actor):
    ctx = ToolContext(actor=actor, client=BusinessClient(actor))
    result = await execute_tool(
        ctx, ToolCall(id="c1", name="get_team_members", arguments='{"team_id": "not-a-uuid"}')
    )
    assert "Invalid arguments" in result["error"]


async def test_unknown_tool(actor):
    ctx = ToolContext(actor=actor, client=BusinessClient(actor))
    assert (
        "Unknown tool"
        in (await execute_tool(ctx, ToolCall(id="c1", name="drop_database", arguments="{}")))["error"]
    )


async def test_change_tools_without_an_approval_action_are_refused(actor, monkeypatch):
    class NoArgs(BaseModel):
        pass

    ran = []

    async def handler(ctx, args):
        ran.append(True)

    risky = Tool(
        name="create_meeting",
        description="",
        args_model=NoArgs,
        handler=handler,
        level=ActionLevel.CHANGE,
        category="teams",
        progress_label="",
    )
    monkeypatch.setattr(agent_service, "get_tool", lambda name: risky)

    ctx = ToolContext(actor=actor, client=BusinessClient(actor))
    result = await execute_tool(ctx, ToolCall(id="c1", name="create_meeting", arguments="{}"))
    assert result == {"error": APPROVAL_NOT_AVAILABLE}
    assert ran == []


async def test_people_questions_force_a_tool_call_on_the_first_round_only(actor):
    _, http = fake_api()
    llm = ScriptedLLM(
        LLMResult(content="", tool_calls=[ToolCall(id="c1", name="list_teams", arguments="{}")]),
        LLMResult(content="<person> leads it."),
    )
    agent = AgentService(llm=llm, client_factory=lambda a, cid: BusinessClient(a, cid, http_client=http))
    await collect(agent.run(actor, "conv-1", [], "Who leads the AI team?"))
    assert llm.required == [True, False]


async def test_small_talk_does_not_force_tools(actor):
    _, http = fake_api()
    llm = ScriptedLLM(LLMResult(content="Hello!"))
    agent = AgentService(llm=llm, client_factory=lambda a, cid: BusinessClient(a, cid, http_client=http))
    await collect(agent.run(actor, "conv-1", [], "hello there"))
    assert llm.required == [False]


def approvals_api():
    """Gateway that accepts proposals at POST /approvals and records every request."""
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request):
        requests.append(request)
        if request.url.path == "/api/app/auth/me":
            return httpx.Response(
                200, json={"user": {"firstName": "<first>", "timezone": "UTC"}, "organization": {}}
            )
        if request.url.path == "/api/app/approvals" and request.method == "POST":
            body = json.loads(request.content)
            return httpx.Response(
                201,
                json={
                    "approval": {
                        "id": "a1",
                        "summary": "Add busy time “<title>”",
                        "details": ["<when>"],
                        "status": "PENDING",
                        "payload_seen": body,
                    }
                },
            )
        return httpx.Response(404, json={"message": "Not found"})

    return requests, httpx.AsyncClient(transport=httpx.MockTransport(handler))


async def test_a_change_is_only_proposed_never_run(actor):
    requests, http = approvals_api()
    args = {"kind": "busy", "title": "<title>", "day": "2026-11-20", "start": "13:00", "end": "14:00"}
    llm = ScriptedLLM(
        LLMResult(
            content="", tool_calls=[ToolCall(id="c1", name="add_to_calendar", arguments=json.dumps(args))]
        ),
        LLMResult(content="It's ready — press Confirm.", model="m"),
    )
    agent = AgentService(llm=llm, client_factory=lambda a, cid: BusinessClient(a, cid, http_client=http))

    events = await collect(agent.run(actor, "conv-1", [], "block 1 to 2 pm today for lunch"))

    assert [e["type"] for e in events] == ["tool_start", "approval_required", "tool_end", "content", "done"]
    assert events[1]["approval"]["id"] == "a1"
    writes = [r for r in requests if r.method != "GET"]
    assert [r.url.path for r in writes] == ["/api/app/approvals"]  # nothing else was written
    sent = json.loads(writes[0].content)
    assert sent["action"] == "calendar_entry.create" and sent["conversationId"] == "conv-1"
    assert sent["payload"] == {
        "kind": "BUSY",
        "title": "<title>",
        "allDay": False,
        "date": "2026-11-20",
        "attendeeIds": [],
        "start": "13:00",
        "end": "14:00",
    }
    # The model is told it is waiting — and never sees the internal approval object.
    tool_result = json.loads(llm.calls[1][0][-1]["content"])
    assert tool_result["status"] == "waiting_for_user_approval"
    assert "_approval" not in tool_result and "Never say it is added" in tool_result["note"]


async def test_bad_times_are_sent_back_to_the_model_not_proposed(actor):
    requests, http = approvals_api()
    ctx = ToolContext(actor=actor, client=BusinessClient(actor, "conv-1", http_client=http))
    args = {"kind": "busy", "title": "<title>", "day": "2026-11-20", "start": "14:00", "end": "13:00"}
    result = await execute_tool(ctx, ToolCall(id="c1", name="add_to_calendar", arguments=json.dumps(args)))
    assert "end must be after start" in result["error"]
    assert requests == []
