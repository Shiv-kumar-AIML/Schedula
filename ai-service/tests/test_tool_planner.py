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
