import pytest

from app.agent.tool_planner import matched_categories, select_tools
from app.tools.base import ToolContext
from app.tools.leave_tools import (
    DATES_NOT_GIVEN,
    ApplyLeaveArgs,
    LeaveBalanceArgs,
    ListLeaveArgs,
    _leave_balance,
    _list_leave,
    _propose_leave,
    rules_text,
)

TYPE = "33333333-3333-4333-8333-333333333333"


def test_rules_are_written_in_code():
    rules = rules_text(
        {
            "annualAllowance": 12,
            "accrual": "MONTHLY",
            "allowedDuringProbation": False,
            "sandwich": True,
            "limitDays": 2,
            "limitPeriod": "MONTH",
            "requiresApproval": False,
        }
    )
    assert rules == [
        "12 days a year, credited monthly",
        "not during probation",
        "sandwich rule: weekends/holidays between leave days count",
        "at most 2 days per month",
        "no approval needed",
    ]
    assert rules_text({"unlimited": True, "isPaid": False}) == ["no fixed allowance", "unpaid"]


def test_leave_words_pick_the_leave_tools():
    assert "leave" in matched_categories("mujhe kal chutti chahiye")
    assert "leave" in matched_categories("how many sick leaves do I have left?")
    names = {t.name for t in select_tools("apply leave for friday", role="MEMBER")}
    assert {"get_leave_balance", "apply_leave", "list_leave_requests"} <= names


@pytest.mark.asyncio
async def test_leave_is_only_proposed_for_days_the_user_named(actor):
    args = ApplyLeaveArgs(leave_type_id=TYPE, start_date="2027-01-08", end_date="2027-01-08")
    ctx = ToolContext(actor=actor, client=None, user_message="I need a leave")
    assert (await _propose_leave(ctx, args))["error"] == DATES_NOT_GIVEN
    ctx = ToolContext(actor=actor, client=None, user_message="leave on friday, half day, doctor visit")
    half = ApplyLeaveArgs(
        leave_type_id=TYPE, start_date="2027-01-08", end_date="2027-01-08", start_half=True, reason=" doctor "
    )
    assert await _propose_leave(ctx, half) == {
        "leaveTypeId": TYPE,
        "startDate": "2027-01-08",
        "endDate": "2027-01-08",
        "startHalf": True,
        "endHalf": False,
        "reason": "doctor",
    }


def test_end_before_start_is_refused():
    with pytest.raises(ValueError):
        ApplyLeaveArgs(leave_type_id=TYPE, start_date="2027-01-08", end_date="2027-01-07")


@pytest.mark.asyncio
async def test_balance_shows_rules_and_is_looked_up_once(actor):
    class Client:
        calls = 0

        async def leave_balances(self):
            Client.calls += 1
            return {
                "employee": {"onProbationUntil": "2027-03-01"},
                "leaveYear": {"year": 2027},
                "balances": [
                    {
                        "leaveType": {"id": TYPE, "name": "<leave type>", "unlimited": False},
                        "available": 4.5,
                        "used": 1,
                        "pending": 0.5,
                        "nextCredit": {"on": "2027-02-01", "days": 1},
                    }
                ],
            }

        async def leave_types(self):
            rules = {"id": TYPE, "annualAllowance": 12, "accrual": "MONTHLY", "sandwich": True}
            return {"leaveTypes": [rules]}

    ctx = ToolContext(actor=actor, client=Client(), user_message="my leave")
    out = await _leave_balance(ctx, LeaveBalanceArgs())
    assert out["on_probation_until"] == "2027-03-01"
    assert out["types"][0]["available"] == 4.5
    assert out["types"][0]["rules"][1].startswith("sandwich rule")
    again = await _leave_balance(ctx, LeaveBalanceArgs())
    assert Client.calls == 1 and "note" in again


@pytest.mark.asyncio
async def test_empty_leave_list_says_so(actor):
    class Client:
        async def list_leave_requests(self, view):
            assert view == "approvals"
            return {"requests": [], "approvalsWaiting": 0}

    out = await _list_leave(ToolContext(actor=actor, client=Client()), ListLeaveArgs(view="approvals"))
    assert out["requests"] == [] and "next_step" in out


def test_pimon_hears_about_a_work_anniversary_only_from_the_api():
    from app.prompts.system import anniversary_lines, build_system_prompt

    me = {"user": {"firstName": "<person>"}, "organization": {"name": "<company>"}}
    assert anniversary_lines(me) == []
    assert "work anniversary" not in build_system_prompt(me)
    me["workAnniversary"] = {"years": 3, "since": "2023-12-22"}
    assert "completes 3 years at <company>" in build_system_prompt(me)
    me["workAnniversary"] = {"years": 1}
    assert "completes 1 year at" in anniversary_lines(me)[0]
