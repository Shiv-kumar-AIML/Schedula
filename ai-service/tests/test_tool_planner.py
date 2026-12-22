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


def test_company_questions_get_the_company_tools():
    names = {t.name for t in select_tools("who is <person>'s manager?")}
    assert {"find_employees", "get_reporting_line"} <= names
    assert "company" in matched_categories("which department is <person> in")
    assert "company" in matched_categories("<person> kab joined hua")
    # A plain people question doesn't pull them in.
    assert "company" not in matched_categories("who is on my team?")


def test_adding_someone_by_job_title_offers_the_employee_tools():
    names = {t.name for t in select_tools("Add <person> as a backend engineer")}
    assert "add_employee" in names
