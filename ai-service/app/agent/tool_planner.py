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
    "teams": ("team", "teams", "member", "members", "people", "colleague", "colleagues", "lead", "manager"),
}


def matched_categories(message: str) -> set[str]:
    text = message.lower()
    found: set[str] = set()
    for category, words in CATEGORY_KEYWORDS.items():
        if any(re.search(rf"\b{re.escape(word)}\b", text) for word in words):
            found.add(category)
    return found


def select_tools(message: str, tools: list[Tool] | None = None) -> list[Tool]:
    categories = matched_categories(message) | ALWAYS_ON
    return [tool for tool in (tools if tools is not None else ALL_TOOLS) if tool.category in categories]
