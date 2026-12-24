"""Chooses the tools offered to the model for one turn.

Sending every tool schema on every request costs tokens and invites wrong tool choices
(blueprint §6.6), so each tool has a category and a turn only gets the categories its
message is about. ALWAYS_ON categories underpin almost every request (who is "my team"?)
and are always included.
"""

import re

from app.tools.base import Tool
from app.tools.registry import ALL_TOOLS

ALWAYS_ON: frozenset[str] = frozenset({"teams"})

# category -> keywords (whole-word, case-insensitive). Add a row per new module.
CATEGORY_KEYWORDS: dict[str, tuple[str, ...]] = {
    "teams": (
        "team",
        "teams",
        "member",
        "members",
        "people",
        "person",
        "colleague",
        "colleagues",
        "teammate",
        "teammates",
        "lead",
        "leads",
        "led",
        "leader",
        "manager",
        "group",
        "groups",
        "create",
        "add",
        "who",
        "whom",
        "someone",
        # Scheduling always starts by resolving people.
        "meeting",
        "meetings",
        "meet",
        "schedule",
        "book",
        "invite",
        "call",
        "sync",
        "interview",
        # Hinglish.
        "kaun",
        "kon",
        "saath",
        "sath",
        "milna",
        "meeting",
        "bulao",
        "sab",
        "sabko",
        "everyone",
    ),
    # Employees, reporting lines, departments and offices (company_tools.py).
    "company": (
        "employee",
        "employees",
        "staff",
        "designation",
        "department",
        "departments",
        "dept",
        "office",
        "offices",
        "report",
        "reports",
        "reporting",
        "manager",
        "managers",
        "boss",
        "ceo",
        "hr",
        "hierarchy",
        "org",
        "joined",
        "joining",
        "tenure",
        "probation",
        # Job titles: "add <person> as a backend engineer".
        "engineer",
        "developer",
        "designer",
        "intern",
        "analyst",
        "executive",
        "associate",
        # Changes HR asks for.
        "hire",
        "hired",
        "onboard",
        "onboarding",
        "joiner",
        "new",
        "link",
        "resend",
        "bulk",
        "review",
        "reviewed",
        "details",
        "confirm",
        "batch",
        "everyone",
        "invite",
        "whatsapp",
        "settings",
        "weekend",
        "update",
        "change",
        "rename",
        "move",
        "create",
        # Hinglish.
        "kab",
        "senior",
        "bana",
        "banao",
        "jodo",
        "badlo",
    ),
    # Tasks (task_tools.py). "Give <person> the Q4 report by Friday" also pulls in "teams" (people).
    "tasks": (
        "task",
        "tasks",
        "todo",
        "to-do",
        "assign",
        "assigned",
        "give",
        "work",
        "deadline",
        "due",
        "overdue",
        "pending",
        "finish",
        "finished",
        "done",
        "complete",
        "completed",
        "plate",
        # Hinglish.
        "kaam",
        "karna",
        "khatam",
        "dedo",
    ),
    # Leave (leave_tools.py): balances, the company's rules, applying.
    "leave": (
        "leave",
        "leaves",
        "vacation",
        "holiday",
        "holidays",
        "pto",
        "sick",
        "off",
        "half day",
        "half-day",
        "balance",
        "probation",
        "sandwich",
        "approve",
        "approvals",
        # Hinglish.
        "chutti",
        "chhutti",
        "chuti",
        "chuttiyan",
        "bimar",
    ),
    # The user's Skedula meetings (meeting_tools.py): what's coming up, who's going, the room.
    "meetings": (
        "meeting",
        "meetings",
        "rsvp",
        "agenda",
        "video",
        "room",
        "join",
        "joining",
        "invited",
        "invite",
        "standup",
        "call",
        "calls",
        "calling",
        "ring",
        "phone",
        "huddle",
        "connect",
        "now",
        "urgent",
        "urgently",
        "emergency",
        "asap",
        # Hinglish.
        "milna",
        "milte",
        "abhi",
        "turant",
        "bulao",
        "bula",
        "baat",
    ),
    # Availability and slots. Scheduling words also pull in "teams" above (resolving people).
    "calendar": (
        "calendar",
        "free",
        "busy",
        "available",
        "availability",
        "slot",
        "slots",
        "time",
        "when",
        "schedule",
        "meeting",
        "meetings",
        "meet",
        "book",
        "call",
        "sync",
        "interview",
        "today",
        "tomorrow",
        "week",
        "monday",
        "tuesday",
        "wednesday",
        "thursday",
        "friday",
        "saturday",
        "sunday",
        "morning",
        "afternoon",
        "evening",
        "agenda",
        "add",
        "block",
        "lunch",
        "focus",
        "leave",
        "remind",
        "daal",
        "daalo",
        "jod",
        "jodo",
        "rakh",
        "events",
        "event",
        "plans",
        "set up",
        "setup",
        "arrange",
        "tonight",
        "noon",
        "emergency",
        "urgent",
        # Hinglish.
        "kal",
        "aaj",
        "parso",
        "abhi",
        "khali",
        "khaali",
        "baje",
        "samay",
        "waqt",
    ),
}


# A clock time, a date or a length ("at 5pm", "17:00", "2026-01-31", "30 min") is about the calendar
# even when no scheduling word is used: "set up 30 minutes with <person> at 17:00".
_WHEN = re.compile(
    r"\b\d{1,2}[:.]\d{2}\b|\b\d{1,2}\s*(?:am|pm|a\.m|p\.m)\b|\b\d{4}-\d{2}-\d{2}\b"
    r"|\b\d+\s*-?\s*(?:min|mins|minutes?|hours?|hrs?|ghante|ghanta)\b"
    r"|\b(?:half an|an|ek|aadha) (?:hour|ghanta)\b"
)


def matched_categories(message: str) -> set[str]:
    text = message.lower()
    found: set[str] = set()
    for category, words in CATEGORY_KEYWORDS.items():
        if any(re.search(rf"\b{re.escape(word)}\b", text) for word in words):
            found.add(category)
    if _WHEN.search(text):
        found.add("calendar")
    return found


def select_tools(message: str, tools: list[Tool] | None = None, role: str | None = None) -> list[Tool]:
    """The tools for this turn: the categories the message is about, minus tools the user's role
    may not use (a regular member never sees HR's or a manager's tools)."""
    categories = matched_categories(message) | ALWAYS_ON
    return [
        tool
        for tool in (tools if tools is not None else ALL_TOOLS)
        if tool.category in categories and tool.allowed_for(role)
    ]


def withheld_tools(message: str, role: str | None) -> list[Tool]:
    """Tools this message is about that the user's role may not use (HR's or a manager's work)."""
    categories = matched_categories(message) | ALWAYS_ON
    return [tool for tool in ALL_TOOLS if tool.category in categories and not tool.allowed_for(role)]


# What Pimon may use when asked in a team chat (D47): everyone there reads the answer, so only tools
# whose results are fine to share — who works here, who is free, meeting times — and proposals the
# asker confirms. The asker's own agenda, tasks, leave and HR work stay on their private Pimon page.
CHAT_TOOLS: frozenset[str] = frozenset(
    {
        "list_teams",
        "get_team_members",
        "search_members",
        "find_people",
        "check_availability",
        "find_meeting_slots",
        "add_to_calendar",
        "start_call",
        "assign_task",
        "find_employees",
        "get_reporting_line",
    }
)


def chat_tools(tools: list[Tool]) -> list[Tool]:
    return [tool for tool in tools if tool.name in CHAT_TOOLS]


ROLE_NOTE = (
    "(For this user, from Skedula — their role.) These are done by HR or a manager, not by this user: "
    "{jobs}. If they ask for one, say in one short sentence that their HR or manager does it, and offer "
    "what you can do for them instead. Never use another tool as a substitute (for example, never put it "
    "on the calendar)."
)


def requires_lookup(message: str) -> bool:
    """True when the message is about organisation data (people, teams, …). The first model
    round is then forced to call a tool: models otherwise answer follow-ups like "who leads
    it?" from memory — measured: they invent names instead of looking them up."""
    return bool(matched_categories(message))
