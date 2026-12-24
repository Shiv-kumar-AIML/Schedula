"""Meeting tools — the user's Skedula meetings (docs/07_MEETING_ROOM_AND_CHAT.md, D42).

Pimon can say what's coming up, who is going and whether the room is open, and start a call now
(D46; the person confirms, then it rings). Joining, RSVP and the agenda are done by the person in
the app (Meetings). Times are written in code, in the user's Skedula timezone.
"""

import re
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.agent.policies import ActionLevel
from app.tools.base import ALREADY_LOOKED_UP, Tool, ToolContext
from app.tools.calendar_tools import _RIGHT_NOW, _TIME_GIVEN, format_span, said_urgent, wants_now

_STATUS = {"LIVE": "happening now", "ENDED": "ended", "SCHEDULED": "scheduled"}
_REPLY = {"ACCEPTED": "going", "DECLINED": "not going", "PENDING": "hasn't replied"}

MEETINGS_NEXT_STEP = (
    "Joining the video room, replying going / not going and editing the agenda are done by the user "
    "in Skedula's Meetings page — you can't do them. Point them there when they ask."
)


class ListMeetingsArgs(BaseModel):
    when: Literal["upcoming", "past"] = Field(
        default="upcoming", description="upcoming (default) or past meetings"
    )
    model_config = ConfigDict(extra="forbid")


def meeting_item(m: dict[str, Any], zone: str | None) -> dict[str, Any]:
    """One meeting in plain words (deterministic, no model maths)."""
    item: dict[str, Any] = {
        "title": str(m.get("title", ""))[:200],
        "when": "all day" if m.get("allDay") else format_span(m["start"], m["end"], zone),
        "status": _STATUS.get(m.get("status", ""), "scheduled"),
        "organiser": "you" if m.get("isOrganizer") else (m.get("organizer") or {}).get("name"),
        "going": f"{m.get('going', 0)} of {m.get('attendeeCount', 0)}",
    }
    if not m.get("isOrganizer"):
        item["your_reply"] = _REPLY.get(m.get("myResponse", ""), "hasn't replied")
    if m.get("location"):
        item["where"] = str(m["location"])[:200]
    if m.get("status") != "ENDED":
        item["video_room"] = "open now" if m.get("canJoin") else "opens 15 minutes before the start"
    return item


async def _list_meetings(ctx: ToolContext, args: ListMeetingsArgs) -> Any:
    key = f"meetings:{args.when}"
    if key in ctx.seen:
        return {**ctx.seen[key], "note": ALREADY_LOOKED_UP}
    data = await ctx.client.list_meetings(args.when)
    me = await ctx.client.get_me()
    zone = (me.get("user") or {}).get("timezone")
    meetings = data.get("meetings", [])
    out: dict[str, Any] = {
        "meetings": [meeting_item(m, zone) for m in meetings[:20]],
        "count": len(meetings),
        "next_step": MEETINGS_NEXT_STEP,
    }
    if not meetings:
        out["meetings"] = f"No {args.when} meetings."
    ctx.seen[key] = out
    return out


class StartCallArgs(BaseModel):
    everyone_in_chat: bool = Field(
        False, description="In a team chat: call everyone in this chat ('call everyone', 'sab ko bulao')"
    )
    attendee_ids: list[UUID] = Field(
        default_factory=list,
        max_length=50,
        description="Or only these people: ids from the chat's people list, find_people or get_team_members",
    )
    about: str | None = Field(
        None, max_length=120, description="What it's about, 2-6 words, only if the user said it"
    )
    urgent: bool = Field(
        False, description="true only when the user says it's urgent or an emergency: rings busy people too"
    )
    model_config = ConfigDict(extra="forbid")


_CALL_ASKED = re.compile(
    r"\b(call\w*|ring|phone|huddle|connect|hop on|jump on|get (everyone|them|us) (on|together)|video|"
    r"bula\w*|baat|jod\w*|meet\w*|milte|milna)\b",
    re.IGNORECASE,
)
CALL_NOT_ASKED = "The user didn't ask to call anyone now, so nothing was proposed. Answer what they asked."
CALL_LATER = (
    "The user named a time, so this isn't a call for now. Use add_to_calendar (kind=meeting) for that time."
)
CALL_WHO = (
    "Nobody to call was given. If the user named someone, look them up with find_people and pass their "
    "ids; otherwise ask who to call (one short question)."
)


async def _start_call(ctx: ToolContext, args: StartCallArgs) -> dict[str, Any]:
    """Builds the operation (the API's call.start). Rings nobody: the person confirms it first."""
    said = ctx.user_message
    urgent = said_urgent(said)
    if not (_CALL_ASKED.search(said) or wants_now(said) or urgent or _CALL_ASKED.search(ctx.last_reply)):
        return {"error": CALL_NOT_ASKED}
    if _TIME_GIVEN.search(said) and not _RIGHT_NOW.search(said):
        return {"error": CALL_LATER}
    people = {str(u) for u in args.attendee_ids} - {ctx.actor.user_id}
    payload: dict[str, Any] = {"urgent": urgent}
    if args.about and args.about.strip():
        payload["title"] = args.about.strip()
    if ctx.chat:
        here = {str(p.id) for p in ctx.chat.people} - {ctx.actor.user_id}
        # Everyone here, or everyone here named one by one: the chat's own call.
        if args.everyone_in_chat or (people and people == here and not ctx.chat.more_people):
            return {**payload, "conversationId": str(ctx.chat.id)}
    if not people:
        return {"error": CALL_WHO}
    return {**payload, "attendeeIds": sorted(people)}


MEETING_TOOLS: list[Tool] = [
    Tool(
        name="start_call",
        description=(
            "Start a video call in Skedula NOW and ring the people. Use for 'call <person>', 'call "
            "everyone', 'get them on a call', an emergency, or a meeting right now. It does NOT ring by "
            "itself: the user gets a confirmation card. A normal call rings only people who are "
            "free; an urgent one rings everyone. For a later time use add_to_calendar."
        ),
        args_model=StartCallArgs,
        handler=_start_call,
        level=ActionLevel.CHANGE,
        category="meetings",
        progress_label="Preparing the call…",
        approval_action="call.start",
    ),
    Tool(
        name="list_my_meetings",
        description=(
            "The user's Skedula meetings (ones they organise or are invited to): upcoming or past, with "
            "time, organiser, who is going, the user's own reply and whether the video room is open."
        ),
        args_model=ListMeetingsArgs,
        handler=_list_meetings,
        level=ActionLevel.READ,
        category="meetings",
        progress_label="Checking your meetings…",
    ),
]
