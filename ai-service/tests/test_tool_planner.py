from app.agent.tool_planner import matched_categories, select_tools
from app.tools.registry import ALL_TOOLS


def test_keywords_pick_their_category():
    assert matched_categories("who is on my team?") == {"teams"}
    assert matched_categories("hello there") == set()


def test_always_on_tools_are_offered():
    names = {t.name for t in select_tools("hello")}
    assert {"list_teams", "get_team_members", "search_members"} <= names


def test_every_tool_has_a_valid_schema():
    for tool in ALL_TOOLS:
        schema = tool.openai_schema()
        assert schema["function"]["name"] == tool.name
        assert schema["function"]["parameters"]["type"] == "object"


def test_follow_ups_and_scheduling_need_a_lookup():
    from app.agent.tool_planner import requires_lookup

    assert requires_lookup("Who leads it?")
    assert requires_lookup("Book a meeting with <person> tomorrow")
    assert requires_lookup("kal <person> ke saath meeting")
    assert not requires_lookup("thanks!")


def test_a_time_or_a_length_is_about_the_calendar():
    for asked in (
        "set up 30 minutes with <person> on 2027-01-04 at 17:00 about pricing",
        "<person> and me, 5pm, pricing",
        "half an hour with <person>",
        "<person> ke saath 30 min",
    ):
        assert "add_to_calendar" in {t.name for t in select_tools(asked)}, asked
    assert "calendar" not in matched_categories("version 2 of the 30 page report")


def test_company_questions_get_the_company_tools():
    names = {t.name for t in select_tools("who is <person>'s manager?")}
    assert {"find_employees", "get_reporting_line"} <= names
    assert "company" in matched_categories("which department is <person> in")
    assert "company" in matched_categories("<person> kab joined hua")
    # A plain people question doesn't pull them in.
    assert "company" not in matched_categories("who is on my team?")


def test_adding_someone_by_job_title_offers_the_employee_tools():
    names = {t.name for t in select_tools("Add <person> as a backend engineer", role="HR")}
    assert "add_employee" in names


def test_a_regular_member_never_gets_hr_or_manager_tools():
    hr_ask = "add <person> as a backend engineer and make a join link for the team"
    member = {t.name for t in select_tools(hr_ask, role="MEMBER")}
    assert not {"add_employee", "create_join_link", "create_team", "update_employee"} & member
    # They still get their own work: lookups and tasks.
    assert "find_employees" in member
    assert "assign_task" in {t.name for t in select_tools("add a task for me", role="MEMBER")}
    hr = {t.name for t in select_tools(hr_ask, role="HR")}
    assert {"add_employee", "create_join_link"} <= hr
    assert "create_team" in {t.name for t in select_tools("create a team called <team name>", role="MANAGER")}


def test_a_member_is_told_who_does_hr_work_instead_of_improvising():
    from app.agent.tool_planner import ROLE_NOTE, withheld_tools

    held = {t.plain for t in withheld_tools("add <person> as a backend engineer", "MEMBER")}
    assert "adding employees" in held
    assert withheld_tools("add <person> as a backend engineer", "HR") == []
    assert "never put it on the calendar" in ROLE_NOTE


async def test_a_tool_the_role_lacks_is_refused_with_who_does_it(actor):
    from app.services.agent_service import execute_tool
    from app.services.llm_client import ToolCall
    from app.tools.base import ToolContext

    ctx = ToolContext(actor=actor, client=None, user_message="x", role="MEMBER")
    out = await execute_tool(ctx, ToolCall(id="c1", name="add_employee", arguments="{}"), {"add_employee"})
    assert "HR or their manager" in out["error"]
