import pytest

from app.agent.policies import ActionLevel
from app.agent.tool_planner import matched_categories, requires_lookup, select_tools
from app.tools.base import ToolContext
from app.tools.meeting_tools import MEETINGS_NEXT_STEP, ListMeetingsArgs, _list_meetings, meeting_item
from app.tools.registry import get_tool

MEETING = {
    "id": "m1",
    "title": "Design review",
    "start": "2027-01-08T05:30:00.000Z",
    "end": "2027-01-08T06:15:00.000Z",
    "allDay": False,
    "location": None,
    "status": "SCHEDULED",
    "organizer": {"userId": "u2", "name": "<person>"},
    "isOrganizer": False,
    "myResponse": "PENDING",
    "attendeeCount": 3,
    "going": 2,
    "canJoin": False,
}


def test_meeting_words_pick_the_meeting_tool():
    assert "meetings" in matched_categories("what meetings do I have tomorrow?")
    assert "meetings" in matched_categories("is the room open, can I join?")
    assert requires_lookup("any meetings today?")
    assert "list_my_meetings" in {t.name for t in select_tools("my meetings this week", role="MEMBER")}


def test_the_tool_only_reads():
    tool = get_tool("list_my_meetings")
    assert tool is not None and tool.level == ActionLevel.READ and tool.approval_action is None


def test_a_meeting_is_written_in_code_in_the_users_timezone():
    item = meeting_item(MEETING, "Asia/Kolkata")
    assert item == {
        "title": "Design review",
        "when": "Fri 8 Jan, 11 am – 11:45 am",
        "status": "scheduled",
        "organiser": "<person>",
        "going": "2 of 3",
        "your_reply": "hasn't replied",
        "video_room": "opens 15 minutes before the start",
    }
    mine = meeting_item({**MEETING, "isOrganizer": True, "status": "LIVE", "canJoin": True}, "UTC")
    assert mine["organiser"] == "you" and "your_reply" not in mine and mine["video_room"] == "open now"
    assert "video_room" not in meeting_item({**MEETING, "status": "ENDED"}, "UTC")


@pytest.mark.asyncio
async def test_meetings_are_looked_up_once_per_turn(actor):
    class Client:
        calls = 0

        async def list_meetings(self, when):
            Client.calls += 1
            assert when == "upcoming"
            return {"meetings": [MEETING]}

        async def get_me(self):
            return {"user": {"timezone": "UTC"}}

    ctx = ToolContext(actor=actor, client=Client(), user_message="my meetings")
    first = await _list_meetings(ctx, ListMeetingsArgs())
    assert first["count"] == 1 and first["next_step"] == MEETINGS_NEXT_STEP
    again = await _list_meetings(ctx, ListMeetingsArgs())
    assert Client.calls == 1 and "note" in again


def test_args_are_strict():
    with pytest.raises(ValueError):
        ListMeetingsArgs(when="soon")
    with pytest.raises(ValueError):
        ListMeetingsArgs(user_id="x")
