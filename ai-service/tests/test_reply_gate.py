import json

from app.agent.reply_gate import DONE_NUDGE, LEAK_NUDGE, PROMISE_NUDGE, check_reply
from app.services.agent_service import AgentService
from app.services.business_client import BusinessClient
from app.services.llm_client import LLMResult, ToolCall
from tests.test_agent_service import ScriptedLLM, approvals_api, collect

OFFERED = {"find_people", "add_to_calendar"}


def test_a_promise_without_the_tool_is_sent_back():
    assert check_reply("I'll add a busy block for you at 5 pm.", OFFERED, {"find_people"}) == PROMISE_NUDGE
    assert check_reply("Let me set up that meeting now.", OFFERED, set()) == PROMISE_NUDGE


def test_a_promise_after_the_tool_ran_or_without_the_tool_offered_is_fine():
    assert check_reply("I'll add it as soon as you confirm the card.", OFFERED, {"add_to_calendar"}) is None
    assert check_reply("I'll add it.", {"find_people"}, set()) is None


def test_a_question_is_not_a_promise():
    assert check_reply("What time should the busy block start?", OFFERED, set()) is None


def test_quoting_an_internal_note_is_sent_back():
    leaked = "Not in this workspace: <person>. Say so ONCE, briefly, and never look them up again."
    assert check_reply(leaked, OFFERED, {"find_people"}) == LEAK_NUDGE


async def test_the_loop_gives_one_more_round_and_the_draft_is_discarded(actor):
    requests, http = approvals_api()
    args = {"kind": "busy", "title": "<title>", "day": "2026-11-20", "start": "17:00", "end": "19:00"}
    llm = ScriptedLLM(
        LLMResult(content="I'll add a busy block for you at 5 pm.", model="m"),
        LLMResult(
            content="", tool_calls=[ToolCall(id="c1", name="add_to_calendar", arguments=json.dumps(args))]
        ),
        LLMResult(content="Ready for your OK — press Confirm.", model="m"),
    )
    agent = AgentService(llm=llm, client_factory=lambda a, cid: BusinessClient(a, cid, http_client=http))

    events = await collect(agent.run(actor, "conv-1", [], "add busy time today 5 pm for 2 hours"))

    types = [e["type"] for e in events]
    assert types[:2] == ["content", "reset"]  # the promise was streamed, then discarded
    assert "approval_required" in types
    assert events[-1]["content"] == "Ready for your OK — press Confirm."
    # The model saw the nudge after its draft, and the draft isn't in what gets saved.
    second_round = llm.calls[1][0]
    assert second_round[-1] == {"role": "user", "content": PROMISE_NUDGE}
    assert all(m.get("content") != "I'll add a busy block for you at 5 pm." for m in events[-1]["trace"])


async def test_the_gate_runs_once_per_turn(actor):
    requests, http = approvals_api()
    llm = ScriptedLLM(
        LLMResult(content="I'll add it.", model="m"),
        LLMResult(content="I'll add it, promise.", model="m"),
    )
    agent = AgentService(llm=llm, client_factory=lambda a, cid: BusinessClient(a, cid, http_client=http))
    events = await collect(agent.run(actor, "conv-1", [], "add busy time today 5 pm for 2 hours"))
    assert events[-1]["type"] == "done" and len(llm.calls) == 2  # no loop


def test_saying_it_is_added_while_it_waits_for_confirm_is_sent_back():
    for text in [
        "The block is now on your calendar for today.",
        "✅ Busy time added to your calendar for 6 PM.",
        "The busy time is set for today, 5 PM – 7 PM.",
    ]:
        assert check_reply(text, OFFERED, {"add_to_calendar"}) == DONE_NUDGE, text


def test_claiming_it_is_done_without_proposing_anything_makes_it_act():
    assert (
        check_reply("I've set up a 2-hour slot at 5 pm, please confirm.", OFFERED, {"find_people"})
        == PROMISE_NUDGE
    )


def test_the_honest_reply_goes_out():
    assert (
        check_reply(
            "Ready for your OK: Gym, today 6–7 PM. Press Confirm on the card.", OFFERED, {"add_to_calendar"}
        )
        is None
    )


async def test_a_second_untrue_draft_is_replaced_by_the_code_written_summary(actor):
    requests, http = approvals_api()
    args = {"kind": "busy", "title": "<title>", "day": "2026-11-20", "start": "17:00", "end": "19:00"}
    llm = ScriptedLLM(
        LLMResult(
            content="", tool_calls=[ToolCall(id="c1", name="add_to_calendar", arguments=json.dumps(args))]
        ),
        LLMResult(content="It has been added to your calendar.", model="m"),
        LLMResult(content="Done — it is now on your calendar.", model="m"),
    )
    agent = AgentService(llm=llm, client_factory=lambda a, cid: BusinessClient(a, cid, http_client=http))
    events = await collect(agent.run(actor, "conv-1", [], "add busy time today 5 pm for 2 hours"))
    final = events[-1]["content"]
    assert final.startswith("Ready for your OK: Add busy time “<title>”") and "Confirm" in final
    assert "added to your calendar" not in final


def test_more_ways_of_saying_it_is_saved_and_thinking_out_loud():
    assert (
        check_reply("Suraj isn't here, so I added a busy block.", OFFERED, {"add_to_calendar"}) == DONE_NUDGE
    )
    assert check_reply("Your calendar now shows a 2-hour slot.", OFFERED, {"add_to_calendar"}) == DONE_NUDGE
    assert (
        check_reply("The user's request was to add a busy block.", OFFERED, {"add_to_calendar"}) == LEAK_NUDGE
    )


# --- Audit fixes (2026-12-21) ------------------------------------------------------------------


def test_a_done_claim_is_caught_even_when_the_action_tool_was_not_offered():
    # "haan kar do" matches no planner keyword, so add_to_calendar isn't offered — still untrue.
    from app.agent.reply_gate import FALSE_DONE_NUDGE

    assert check_reply("Done, I've added it to your calendar.", {"find_people"}, set()) == FALSE_DONE_NUDGE
    assert check_reply("Meeting add kar diya hai.", set(), set()) == FALSE_DONE_NUDGE


def test_a_failed_action_call_does_not_count_as_acting():
    # proposed is empty: the add_to_calendar call errored (no time given), so nothing waits for Confirm.
    assert check_reply("It has been added to your calendar.", OFFERED, set()) == PROMISE_NUDGE


async def test_a_second_untrue_promise_is_replaced_and_never_sent(actor):
    from app.agent.reply_gate import NOTHING_ADDED_REPLY

    requests, http = approvals_api()
    llm = ScriptedLLM(
        LLMResult(content="I've added lunch to your calendar.", model="m"),
        LLMResult(content="Lunch has been added to your calendar!", model="m"),
    )
    agent = AgentService(llm=llm, client_factory=lambda a, cid: BusinessClient(a, cid, http_client=http))
    events = await collect(agent.run(actor, "conv-1", [], "add lunch tomorrow 1 pm"))
    assert events[-1]["content"] == NOTHING_ADDED_REPLY
    assert events[-2] == {"type": "content", "delta": NOTHING_ADDED_REPLY}


async def test_a_second_leaking_draft_is_cleaned(actor):
    requests, http = approvals_api()
    llm = ScriptedLLM(
        LLMResult(content="Say so once: <person> is not here.", model="m"),
        LLMResult(content="<person> isn't in this workspace. Never look them up again.", model="m"),
    )
    agent = AgentService(llm=llm, client_factory=lambda a, cid: BusinessClient(a, cid, http_client=http))
    events = await collect(agent.run(actor, "conv-1", [], "who is <person>"))
    assert events[-1]["content"] == "<person> isn't in this workspace."


async def test_a_tool_that_was_not_offered_is_not_run(actor):
    from app.services.agent_service import execute_tool
    from app.tools.base import ToolContext

    call = ToolCall(id="c1", name="add_to_calendar", arguments="{}")
    ctx = ToolContext(actor=actor, client=None, user_message="hi")
    assert "Unknown tool" in (await execute_tool(ctx, call, {"find_people"}))["error"]


async def test_running_out_of_rounds_still_ends_the_turn(actor, monkeypatch):
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "MAX_TOOL_ROUNDS", 1)
    requests, http = approvals_api()
    looping = [ToolCall(id=f"c{i}", name="find_people", arguments='{"query": "<person>"}') for i in range(2)]
    llm = ScriptedLLM(
        LLMResult(content="", tool_calls=[looping[0]]),
        LLMResult(content="", tool_calls=[looping[1]]),  # ignores tools=None on the last round
    )
    agent = AgentService(llm=llm, client_factory=lambda a, cid: BusinessClient(a, cid, http_client=http))
    events = await collect(agent.run(actor, "conv-1", [], "find <person>"))
    assert events[-1]["type"] == "done" and events[-1]["content"]


def test_a_refused_action_is_explained_with_the_apis_own_reason():
    from app.agent.reply_gate import PROMISE_NUDGE, honest_replacement

    text = honest_replacement(
        PROMISE_NUDGE, "I'll add it.", None, "Only HR, admins and the owner can change departments."
    )
    assert (
        text
        == "I couldn't do that: Only HR, admins and the owner can change departments. Nothing was changed."
    )


def test_handing_over_a_link_before_confirm_is_caught():
    from app.agent.reply_gate import DONE_NUDGE

    text = "Here’s the join link you can post in the group: <label>."
    assert check_reply(text, {"create_join_link"}, {"create_join_link"}) == DONE_NUDGE


def test_offering_work_the_role_cant_do_is_caught():
    from app.agent.reply_gate import ROLE_NUDGE, ROLE_REPLY, honest_replacement, role_terms

    terms = role_terms({"creating teams", "adding employees"})
    assert terms == {"team", "employee"}
    draft = "I don't see that team. Would you like me to create a new team for you?"
    assert check_reply(draft, {"list_teams"}, set(), withheld_terms=terms) == ROLE_NUDGE
    assert check_reply(draft, {"list_teams"}, set()) is None
    assert check_reply("That's done by your HR or manager.", set(), set(), withheld_terms=terms) is None
    # Offering work they may do is fine, even when the message also touched withheld work.
    assert (
        check_reply("I'll add a busy block at 5 pm.", {"add_to_calendar"}, set(), withheld_terms=terms)
        != ROLE_NUDGE
    )
    assert honest_replacement(ROLE_NUDGE, draft, None) == ROLE_REPLY


def test_asking_which_time_is_not_an_empty_promise():
    draft = "These work for everyone: Tue 10 am. Which one? I'll set it up."
    assert check_reply(draft, OFFERED, set(), offering_times=True) is None
    assert check_reply("I'll book Tue 10 am now.", OFFERED, set(), offering_times=True) == PROMISE_NUDGE


def test_found_times_are_shown_when_the_model_cant_answer():
    from app.agent.reply_gate import honest_replacement

    text = honest_replacement(PROMISE_NUDGE, "I've booked it.", None, None, ["Tue 5 Jan, 10 am – 10:30 am"])
    assert "Tue 5 Jan, 10 am" in text and "Which one" in text
