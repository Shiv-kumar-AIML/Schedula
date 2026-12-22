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
        # Hinglish.
        "kal",
        "aaj",
        "parso",
        "khali",
        "khaali",
        "baje",
        "samay",
        "waqt",
    ),
}


def matched_categories(message: str) -> set[str]:
    text = message.lower()
    found: set[str] = set()
    for category, words in CATEGORY_KEYWORDS.items():
        if any(re.search(rf"\b{re.escape(word)}\b", text) for word in words):
            found.add(category)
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
