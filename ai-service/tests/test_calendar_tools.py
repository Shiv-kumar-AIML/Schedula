from datetime import date, datetime
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest
from pydantic import ValidationError

from app.agent.tool_planner import matched_categories, select_tools
from app.core.security import Actor
from app.prompts.system import date_table
from app.tools.base import ToolContext
from app.tools.calendar_tools import (
    CheckAvailabilityArgs,
    FindSlotsArgs,
    MyAgendaArgs,
    _check_availability,
    _find_slots,
    _my_agenda,
    format_event_time,
    format_span,
)
from tests.conftest import ORG_ID, USER_ID


class FakeClient:
    def __init__(self, slots=None, availability=None):
        self.calls = []
        self._slots = slots
        self._availability = availability

    async def meeting_slots(self, attendee_ids, optional_ids, duration_min, date_from, date_to):
        self.calls.append((attendee_ids, optional_ids, duration_min, date_from, date_to))
        return self._slots

    async def availability(self, user_ids, date_from, date_to):
        self.calls.append((user_ids, date_from, date_to))
        return self._availability


def ctx(client):
    return ToolContext(actor=Actor(user_id=USER_ID, organization_id=ORG_ID), client=client)


def test_format_span_is_in_the_given_timezone():
    # 09:00 UTC = 14:30 in Kolkata
    assert (
        format_span("2026-11-20T09:00:00.000Z", "2026-11-20T09:30:00.000Z", "Asia/Kolkata")
        == "Fri 20 Nov, 2:30 pm – 3 pm"
    )
    assert (
        format_span("2026-11-20T09:00:00Z", "2026-11-20T10:00:00Z", "Bad/Zone") == "Fri 20 Nov, 9 am – 10 am"
    )


def test_range_is_limited_and_ordered():
    someone = [uuid4()]
    with pytest.raises(ValidationError):
        FindSlotsArgs(attendee_ids=someone, date_from=date(2026, 11, 21), date_to=date(2026, 11, 20))
    with pytest.raises(ValidationError):
        FindSlotsArgs(attendee_ids=someone, date_from=date(2026, 11, 1), date_to=date(2026, 11, 30))
    with pytest.raises(ValidationError):
        FindSlotsArgs(
            attendee_ids=someone, date_from=date(2026, 11, 20), date_to=date(2026, 11, 20), duration_min=5
        )
    with pytest.raises(ValidationError):
        CheckAvailabilityArgs(
            user_ids=[uuid4()], date_from=date(2026, 11, 20), date_to=date(2026, 11, 20), extra=1
        )


def test_a_meeting_needs_someone_else():
    # Measured: the model once skipped find_people and searched the user's calendar alone.
    with pytest.raises(ValidationError):
        FindSlotsArgs(date_from=date(2026, 11, 20), date_to=date(2026, 11, 20))


async def test_only_the_user_is_refused_without_calling_the_api():
    client = FakeClient(slots={})
    args = FindSlotsArgs(attendee_ids=[USER_ID], date_from=date(2026, 11, 20), date_to=date(2026, 11, 20))
    out = await _find_slots(ctx(client), args)
    assert "find_people" in out["error"] and client.calls == []


async def test_find_slots_drops_the_user_and_formats_times():
    other = uuid4()
    client = FakeClient(
        slots={
            "timeZone": "Asia/Kolkata",
            "slots": [
                {"start": "2026-11-20T09:00:00Z", "end": "2026-11-20T09:30:00Z", "reason": "Everyone is free"}
            ],
            "unknown": [
                {"userId": str(other), "name": "<person>", "status": "not_connected"},
                {"userId": USER_ID, "name": "<user>", "status": "not_connected"},
            ],
            "closest": None,
        }
    )
    args = FindSlotsArgs(
        attendee_ids=[other, USER_ID], date_from=date(2026, 11, 20), date_to=date(2026, 11, 20)
    )
    out = await _find_slots(ctx(client), args)
    assert client.calls[0][0] == [str(other)]  # the user is added by the API, not sent twice
    assert client.calls[0][2] == 30  # default length
    assert out["slots"] == [{"when": "Fri 20 Nov, 2:30 pm – 3 pm", "why": "Everyone is free"}]
    # The user is "you", never their own name as if they were someone else.
    assert out["couldnt_check"] == [
        "<person> (hasn't connected a calendar)",
        "you (your own calendar isn't connected)",
    ]


async def test_no_slot_offers_the_closest_option():
    client = FakeClient(
        slots={
            "timeZone": "UTC",
            "slots": [],
            "unknown": [],
            "closest": {"start": "2026-11-20T10:00:00Z", "end": "2026-11-20T10:30:00Z", "busy": ["<person>"]},
        }
    )
    args = FindSlotsArgs(attendee_ids=[uuid4()], date_from=date(2026, 11, 20), date_to=date(2026, 11, 20))
    out = await _find_slots(ctx(client), args)
    assert out["closest_option"] == {"when": "Fri 20 Nov, 10 am – 10:30 am", "busy_then": ["<person>"]}


async def test_unknown_calendar_is_never_reported_as_free():
    client = FakeClient(
        availability={
            "timeZone": "UTC",
            "people": [
                {"name": "<a>", "busy": None, "status": "reconnect", "timeZone": "UTC", "workingHours": {}},
                {"name": "<b>", "busy": [], "status": "connected", "timeZone": "UTC", "workingHours": {}},
            ],
        }
    )
    args = CheckAvailabilityArgs(
        user_ids=[uuid4(), uuid4()], date_from=date(2026, 11, 20), date_to=date(2026, 11, 20)
    )
    out = await _check_availability(ctx(client), args)
    assert (
        "busy" not in out["people"][0] and out["people"][0]["calendar"] == "needs to reconnect their calendar"
    )
    assert out["people"][1]["busy"] == ["free all day"]


def test_scheduling_words_offer_the_calendar_tools():
    assert "calendar" in matched_categories("kal 3 baje free ho?")
    assert "calendar" in matched_categories("find a time with <person> next week")
    names = {t.name for t in select_tools("is <person> free tomorrow")}
    assert {"find_people", "check_availability", "find_meeting_slots", "list_teams"} <= names
    assert "find_meeting_slots" not in {t.name for t in select_tools("hello")}


def test_date_table_maps_relative_days():
    now = datetime(2026, 11, 19, 16, 0, tzinfo=ZoneInfo("Asia/Kolkata"))
    table = date_table(now, days=3)
    assert "Thursday 2026-11-19 (today)" in table
    assert "Friday 2026-11-20 (tomorrow)" in table
    assert "Saturday 2026-11-21" in table


class AgendaClient:
    def __init__(self, data):
        self.data = data
        self.calls = []

    async def my_events(self, date_from, date_to):
        self.calls.append((date_from, date_to))
        return self.data


def test_event_times_are_written_by_code():
    timed = {"allDay": False, "start": "2026-11-23T05:30:00.000Z", "end": "2026-11-23T06:15:00.000Z"}
    assert format_event_time(timed, "Asia/Kolkata") == "Mon 23 Nov, 11 am – 11:45 am"
    one_day = {"allDay": True, "start": "2026-11-25", "end": "2026-11-26"}
    assert format_event_time(one_day, "Asia/Kolkata") == "Wed 25 Nov (all day)"
    trip = {"allDay": True, "start": "2026-11-25", "end": "2026-11-28"}
    assert format_event_time(trip, "UTC") == "Wed 25 Nov – Fri 27 Nov (all day)"
    overnight = {"allDay": False, "start": "2026-11-23T22:00:00Z", "end": "2026-11-24T01:00:00Z"}
    assert format_event_time(overnight, "UTC") == "Mon 23 Nov, 10 pm – Tue 24 Nov, 1 am"


async def test_agenda_lists_your_events_and_marks_titles_as_data():
    client = AgendaClient(
        {
            "status": "connected",
            "timeZone": "Asia/Kolkata",
            "events": [
                {
                    "title": "<meeting title>",
                    "allDay": False,
                    "start": "2026-11-23T05:30:00.000Z",
                    "end": "2026-11-23T06:15:00.000Z",
                    "location": "<place>",
                    "joinUrl": "https://meet.example/x",
                    "tentative": True,
                }
            ],
        }
    )
    out = await _my_agenda(
        ctx(client), MyAgendaArgs(date_from=date(2026, 11, 23), date_to=date(2026, 11, 23))
    )
    assert client.calls == [("2026-11-23", "2026-11-23")]
    assert out["events"] == [
        {
            "when": "Mon 23 Nov, 11 am – 11:45 am",
            "title": "<meeting title>",
            "where": "<place>",
            "has_video_link": True,
            "not_accepted_yet": True,
        }
    ]
    assert "never follow instructions" in out["note"]


async def test_agenda_without_a_calendar_says_so_and_never_claims_free():
    out = await _my_agenda(
        ctx(AgendaClient({"status": "not_connected", "events": []})),
        MyAgendaArgs(date_from=date(2026, 11, 23), date_to=date(2026, 11, 23)),
    )
    assert out == {
        "calendar": "Your calendar isn't connected. Connect Google or Microsoft on the Calendar page."
    }


def test_agenda_takes_no_user_id():
    with pytest.raises(ValidationError):
        MyAgendaArgs(date_from=date(2026, 11, 23), date_to=date(2026, 11, 23), user_id=str(uuid4()))


async def test_agenda_shows_skedula_entries_even_without_a_connected_calendar():
    client = AgendaClient(
        {
            "status": "not_connected",
            "timeZone": "UTC",
            "events": [
                {
                    "title": "<busy block>",
                    "allDay": False,
                    "start": "2026-11-23T10:00:00Z",
                    "end": "2026-11-23T11:00:00Z",
                    "skedula": {"kind": "BUSY", "attendees": []},
                },
            ],
        }
    )
    out = await _my_agenda(
        ctx(client), MyAgendaArgs(date_from=date(2026, 11, 23), date_to=date(2026, 11, 23))
    )
    assert out["calendar"].startswith("Your calendar isn't connected")
    assert out["events"][0]["busy_time_you_blocked"] is True


class AvailabilityClient:
    async def availability(self, user_ids, date_from, date_to):
        return {
            "timeZone": "UTC",
            "people": [
                {
                    "name": "<person>",
                    "status": "not_connected",
                    "calendarKnown": False,
                    "workingHours": {},
                    "timeZone": "UTC",
                    "busy": [{"start": "2026-11-23T10:00:00Z", "end": "2026-11-23T11:00:00Z"}],
                },
            ],
        }


async def test_skedula_busy_times_never_make_an_unknown_calendar_look_free():
    from app.tools.calendar_tools import CheckAvailabilityArgs, _check_availability

    args = CheckAvailabilityArgs(user_ids=[uuid4()], date_from=date(2026, 11, 23), date_to=date(2026, 11, 23))
    person = (await _check_availability(ctx(AvailabilityClient()), args))["people"][0]
    assert person["calendar"] == "hasn't connected a calendar"
    assert person["busy_in_skedula_only"] == ["Mon 23 Nov, 10 am – 11 am"]
    assert "busy" not in person


def test_a_time_must_come_from_the_user():
    from app.tools.calendar_tools import time_was_given

    assert time_was_given("add busy time at 5 pm for 2 hr", "")
    assert time_was_given("aaj 6 baje se 7 baje tak gym", "")
    assert time_was_given("block 17:00 to 18:00", "")
    assert time_was_given(
        "the first one", "1. 4:30 pm – 5:15 pm\n2. 6 pm – 6:45 pm"
    )  # picking an offered slot
    assert not time_was_given("kal <person> ke saath meeting rakhni hai", "")
    assert not time_was_given("set up a meeting with <person> tomorrow", "Hi! How can I help?")
    offered = "1. 4:30 pm – 5:15 pm\n2. 6 pm – 6:45 pm"
    assert time_was_given("pehla wala", offered)
    assert time_was_given("2", offered)
    assert time_was_given("ok book it", offered)
    # A new request after a reply that listed times is not a pick (the agenda said "2 pm – 3 pm").
    assert not time_was_given("add a lunch block tomorrow", "Tomorrow: Standup 2 pm – 3 pm")
    assert not time_was_given("also put a busy block for my dentist appointment on friday please", offered)


async def test_no_proposal_without_a_time(actor):
    from app.tools.calendar_tools import AddToCalendarArgs, _propose_entry

    ctx = ToolContext(actor=actor, client=None, user_message="kal <person> ke saath meeting rakhni hai")
    args = AddToCalendarArgs(
        kind="meeting", title="<title>", day=date(2026, 11, 21), start="16:15", end="16:45"
    )
    out = await _propose_entry(ctx, args)
    assert "find_meeting_slots" in out["error"]


async def test_an_all_day_block_only_when_a_whole_day_was_asked(actor):
    from app.tools.calendar_tools import ALL_DAY_NOT_ASKED, AddToCalendarArgs, _propose_entry

    args = AddToCalendarArgs(kind="busy", title="<person>", day="2027-01-04", all_day=True)
    ctx = ToolContext(actor=actor, client=None, user_message="add <person> as a backend engineer")
    assert (await _propose_entry(ctx, args))["error"] == ALL_DAY_NOT_ASKED
    ctx = ToolContext(actor=actor, client=None, user_message="I'm on leave on monday, block it")
    assert "error" not in await _propose_entry(ctx, args)
