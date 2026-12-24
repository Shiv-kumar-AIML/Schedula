"""Every tool Pimon has, by name. New module → new <module>_tools.py, added here."""

from app.tools.base import Tool
from app.tools.calendar_tools import CALENDAR_TOOLS
from app.tools.company_tools import COMPANY_TOOLS
from app.tools.leave_tools import LEAVE_TOOLS
from app.tools.meeting_tools import MEETING_TOOLS
from app.tools.task_tools import TASK_TOOLS
from app.tools.team_tools import TEAM_TOOLS

ALL_TOOLS: list[Tool] = [
    *TEAM_TOOLS,
    *CALENDAR_TOOLS,
    *COMPANY_TOOLS,
    *TASK_TOOLS,
    *LEAVE_TOOLS,
    *MEETING_TOOLS,
]

_BY_NAME: dict[str, Tool] = {tool.name: tool for tool in ALL_TOOLS}

if len(_BY_NAME) != len(ALL_TOOLS):
    raise RuntimeError("Duplicate tool name in the registry")


def get_tool(name: str) -> Tool | None:
    return _BY_NAME.get(name)
