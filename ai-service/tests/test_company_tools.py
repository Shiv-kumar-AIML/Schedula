from datetime import date

import pytest

from app.tools.base import ToolContext
from app.tools.company_tools import (
    FindEmployeesArgs,
    ReportingLineArgs,
    _find_employees,
    _reporting_line,
    tenure_text,
)

CEO, MGR, DEV = (
    "11111111-1111-4111-8111-111111111111",
    "22222222-2222-4222-8222-222222222222",
    "33333333-3333-4333-8333-333333333333",
)


def emp(id_, name, manager=None, user=None, **kw):
    return {
        "id": id_,
        "name": name,
        "userId": user,
        "status": "ACTIVE",
        "joiningDate": "2025-01-10",
        "manager": {"id": manager, "name": "m"} if manager else None,
        **kw,
    }


class FakeClient:
    def __init__(self, employees):
        self.employees = employees
        self.calls = 0

    async def list_employees(self, query=None, needs_review=False):
        self.calls += 1
        return {"employees": self.employees}


def test_tenure_is_computed_in_code():
    today = date(2026, 12, 22)
    assert tenure_text("2024-09-30", today) == "2 years 2 months"
    assert tenure_text("2026-12-22", today) == "joined today"
    assert tenure_text("2026-12-10", today) == "12 days"
    assert tenure_text("2026-12-25", today) == "starts in 3 days"
    assert tenure_text(None) is None


@pytest.mark.asyncio
async def test_find_employees_returns_job_facts_only_and_marks_you(actor):
    rows = [emp(DEV, "<person>", MGR, user=actor.user_id, phone="+91 98", designation="Engineer")]
    ctx = ToolContext(actor=actor, client=FakeClient(rows), user_message="")
    out = await _find_employees(ctx, FindEmployeesArgs(query="<person>"))
    person = out["employees"][0]
    assert person["isYou"] is True and person["designation"] == "Engineer"
    assert "phone" not in person  # never passed through, even if the API sent it
    assert "timeAtCompany" in person
    # Asking again in the same turn returns the earlier answer.
    again = await _find_employees(ctx, FindEmployeesArgs(query="<person>"))
    assert ctx.client.calls == 1 and "note" in again


@pytest.mark.asyncio
async def test_reporting_line_walks_up_and_lists_reports(actor):
    rows = [emp(CEO, "<ceo>"), emp(MGR, "<manager>", CEO), emp(DEV, "<person>", MGR)]
    ctx = ToolContext(actor=actor, client=FakeClient(rows), user_message="")
    out = await _reporting_line(ctx, ReportingLineArgs(employee_id=MGR))
    assert [m["name"] for m in out["managersUpTheChain"]] == ["<ceo>"]
    assert [r["name"] for r in out["directReports"]] == ["<person>"]


@pytest.mark.asyncio
async def test_reporting_line_survives_a_bad_loop(actor):
    rows = [emp(CEO, "<a>", MGR), emp(MGR, "<b>", CEO)]  # the API refuses this; still no hang
    ctx = ToolContext(actor=actor, client=FakeClient(rows), user_message="")
    out = await _reporting_line(ctx, ReportingLineArgs(employee_id=CEO))
    assert len(out["managersUpTheChain"]) == 1


@pytest.mark.asyncio
async def test_reporting_line_without_an_id_is_the_user(actor):
    rows = [emp(CEO, "<ceo>", user=actor.user_id), emp(DEV, "<person>", CEO)]
    ctx = ToolContext(actor=actor, client=FakeClient(rows), user_message="")
    out = await _reporting_line(ctx, ReportingLineArgs())
    assert out["employee"]["isYou"] is True
    assert [r["name"] for r in out["directReports"]] == ["<person>"]


@pytest.mark.asyncio
async def test_company_structure_returns_departments_and_offices_once(actor):
    from app.tools.company_tools import NoArgs, _company_structure

    class Client:
        calls = 0

        async def list_departments(self):
            Client.calls += 1
            return {
                "departments": [
                    {"id": "d1", "name": "<dept>", "parentId": None, "head": None, "employeeCount": 3}
                ]
            }

        async def list_locations(self):
            return {"locations": [{"name": "<office>", "city": None, "timezone": "UTC"}]}

    ctx = ToolContext(actor=actor, client=Client(), user_message="")
    out = await _company_structure(ctx, NoArgs())
    assert out["departments"][0] == {"id": "d1", "name": "<dept>", "inside": None, "head": None, "people": 3}
    assert out["offices"][0]["name"] == "<office>"
    again = await _company_structure(ctx, NoArgs())
    assert Client.calls == 1 and "note" in again


# --- Changes proposed for the user's OK -------------------------------------------------------

DEPT = "44444444-4444-4444-8444-444444444444"


def _hire(**kw):
    from app.tools.company_tools import AddEmployeeArgs

    base = {"first_name": "<person>", "work_email": "person@co.test", "joining_date": "2027-01-04"}
    return AddEmployeeArgs.model_validate({**base, **kw})


@pytest.mark.asyncio
async def test_add_employee_builds_the_exact_api_payload(actor):
    from app.tools.company_tools import _propose_employee

    ctx = ToolContext(actor=actor, client=None, user_message="add <person>, person@co.test, joining 4 Jan")
    out = await _propose_employee(ctx, _hire(department_id=DEPT, team_ids=[DEPT], designation="Engineer"))
    assert out == {
        "firstName": "<person>",
        "lastName": "",
        "workEmail": "person@co.test",
        "joiningDate": "2027-01-04",
        "designation": "Engineer",
        "departmentId": DEPT,
        "employmentType": "FULL_TIME",
        "teamIds": [DEPT],
        "role": "MEMBER",
    }


@pytest.mark.asyncio
async def test_add_employee_never_invents_an_email_or_a_joining_date(actor):
    from app.tools.company_tools import DATE_NOT_GIVEN, EMAIL_NOT_GIVEN, _propose_employee

    # The model made the email up from the name: refused.
    ctx = ToolContext(actor=actor, client=None, user_message="add <person> as an engineer, joining monday")
    assert (await _propose_employee(ctx, _hire()))["error"] == EMAIL_NOT_GIVEN
    # The email was given, but no joining day: refused (never "today" by default).
    ctx = ToolContext(actor=actor, client=None, user_message="add <person>, person@co.test")
    assert (await _propose_employee(ctx, _hire()))["error"] == DATE_NOT_GIVEN
    # Hinglish day words count.
    ctx = ToolContext(actor=actor, client=None, user_message="person@co.test ko add karo, kal se join")
    assert "error" not in await _propose_employee(ctx, _hire())


def test_every_change_tool_is_approvable_and_gated():
    from app.agent.policies import ActionLevel
    from app.agent.reply_gate import ACTION_TOOLS
    from app.tools.registry import ALL_TOOLS

    changes = {t.name for t in ALL_TOOLS if t.level != ActionLevel.READ}
    assert {"add_employee", "update_employee", "create_team", "add_team_members"} <= changes
    assert all(t.approval_action for t in ALL_TOOLS if t.level != ActionLevel.READ)
    assert changes <= ACTION_TOOLS


def test_the_gate_catches_done_claims_about_hr_changes():
    from app.agent.reply_gate import DONE_NUDGE, PROMISE_NUDGE, check_reply

    offered = {"find_employees", "add_employee"}
    assert (
        check_reply("<person> has been added and the invite was sent.", offered, {"add_employee"})
        == DONE_NUDGE
    )
    assert check_reply("I'll create the team now.", {"create_team"}, set()) == PROMISE_NUDGE
    assert (
        check_reply("Ready for your OK — press Confirm to add <person>.", offered, {"add_employee"}) is None
    )


@pytest.mark.asyncio
async def test_join_link_payload_and_planner(actor):
    from app.agent.tool_planner import select_tools
    from app.tools.company_tools import JoinLinkArgs, _propose_join_link

    out = await _propose_join_link(
        ToolContext(actor=actor, client=None), JoinLinkArgs(label="<team name> batch")
    )
    assert out == {"label": "<team name> batch", "expiresInDays": 3}
    with pytest.raises(ValueError):
        JoinLinkArgs(expires_in_days=7)  # never longer than 3 days
    names = {t.name for t in select_tools("make a link so my whole team can join in bulk", role="HR")}
    assert "create_join_link" in names


@pytest.mark.asyncio
async def test_who_needs_review_asks_the_api_not_the_model(actor):
    from app.agent.tool_planner import select_tools

    class Client:
        params = None

        async def list_employees(self, query=None, needs_review=False):
            Client.params = (query, needs_review)
            return {"employees": []}

    ctx = ToolContext(actor=actor, client=Client(), user_message="")
    out = await _find_employees(ctx, FindEmployeesArgs(needs_review=True))
    assert Client.params == (None, True)
    assert "Nobody is waiting" in out["next_step"]
    assert "find_employees" in {t.name for t in select_tools("who still needs their details reviewed?")}


async def test_settings_can_rename_the_company():
    from app.tools.company_tools import CompanySettingsArgs, _propose_settings

    out = await _propose_settings(None, CompanySettingsArgs(name="Shiva Roots"))
    assert out == {"name": "Shiva Roots"}
