"""Task tools — what's on someone's plate, giving work, finishing it (docs/16_TASKS.md).

Reads run freely. Giving a task and changing its status are CHANGE actions: the handler only
builds the API payload and the user confirms the card. Who may give whom a task is decided by
the API with the user's own role. A due date is only set when the user named a day.
"""

from datetime import date
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.agent.policies import ActionLevel
from app.tools.base import ALREADY_LOOKED_UP, Tool, ToolContext
from app.tools.company_tools import _DAY_GIVEN

DUE_NOT_GIVEN = (
    "The user didn't name a due day, so this wasn't proposed with one. Propose it again without "
    "due_on, or ask when it's due (one short question). Never invent a deadline."
)

_STATUS_TEXT = {"TODO": "to do", "IN_PROGRESS": "in progress", "DONE": "done", "CANCELLED": "cancelled"}


def due_text(due: str | None, status: str, today: date | None = None) -> str | None:
    """'overdue by 2 days', 'due today', 'due tomorrow', 'due in 5 days' — computed in code."""
    if not due:
        return None
    days = (date.fromisoformat(due) - (today or date.today())).days
    if status in ("DONE", "CANCELLED"):
        return f"was due {due}"
    if days < 0:
        return f"overdue by {-days} day{'s' if days != -1 else ''}"
    if days == 0:
        return "due today"
    if days == 1:
        return "due tomorrow"
    return f"due in {days} days ({due})"


class ListTasksArgs(BaseModel):
    view: Literal["mine", "given", "team"] = Field(
        default="mine",
        description=(
            "mine = given to the user; given = the user gave others; team = their teams' and reports' tasks"
        ),
    )
    status: Literal["open", "done", "all"] = "open"
    model_config = ConfigDict(extra="forbid")


async def _list_tasks(ctx: ToolContext, args: ListTasksArgs) -> Any:
    key = f"list_tasks:{args.view}:{args.status}"
    if key in ctx.seen:
        return {**ctx.seen[key], "note": ALREADY_LOOKED_UP}
    data = await ctx.client.list_tasks(args.view, args.status)
    tasks = [
        {
            "id": t["id"],
            "title": t["title"],
            "status": _STATUS_TEXT.get(t["status"], t["status"]),
            "priority": t.get("priority"),
            "due": due_text(t.get("dueOn"), t["status"]),
            "for": "you" if t.get("mine") else t["assignee"]["name"],
            "from": "you" if t.get("givenByMe") else t["createdBy"]["name"],
            "team": (t.get("team") or {}).get("name"),
            "comments": t.get("commentCount"),
        }
        for t in data.get("tasks", [])
    ]
    out: dict[str, Any] = {"tasks": tasks[:40]}
    if len(tasks) > 40:
        out["note"] = f"{len(tasks)} tasks; showing the 40 due soonest."
    if not tasks:
        out["next_step"] = "There are no tasks in this list. Say so plainly."
    ctx.seen[key] = out
    return out


class AssignTaskArgs(BaseModel):
    title: str = Field(..., min_length=1, max_length=200, description="Short, from the user's words")
    assignee_user_id: UUID = Field(
        ..., description="userId from find_people / search_members; the user's own id for themself"
    )
    due_on: date | None = Field(
        default=None, description="YYYY-MM-DD from the date table — only a day the user named"
    )
    priority: Literal["LOW", "MEDIUM", "HIGH", "URGENT"] = "MEDIUM"
    team_id: UUID | None = Field(
        default=None, description="Only if the user said it's a team task (from list_teams)"
    )
    description: str | None = Field(default=None, max_length=2000)
    model_config = ConfigDict(extra="forbid")


async def _propose_task(ctx: ToolContext, args: AssignTaskArgs) -> dict[str, Any]:
    if args.due_on and not (_DAY_GIVEN.search(ctx.user_message) or _DAY_GIVEN.search(ctx.last_reply)):
        return {"error": DUE_NOT_GIVEN}
    payload: dict[str, Any] = {
        "title": args.title.strip(),
        "assigneeUserId": str(args.assignee_user_id),
        "priority": args.priority,
    }
    if args.due_on:
        payload["dueOn"] = args.due_on.isoformat()
    if args.team_id:
        payload["teamId"] = str(args.team_id)
    if args.description:
        payload["description"] = args.description.strip()
    return payload


class TaskStatusArgs(BaseModel):
    task_id: UUID = Field(..., description="From list_tasks")
    status: Literal["DONE", "IN_PROGRESS", "TODO", "CANCELLED"]
    note: str | None = Field(default=None, max_length=1000, description="Optional note when marking it done")
    model_config = ConfigDict(extra="forbid")


async def _propose_status(_ctx: ToolContext, args: TaskStatusArgs) -> dict[str, Any]:
    payload: dict[str, Any] = {"taskId": str(args.task_id), "status": args.status}
    if args.note:
        payload["note"] = args.note.strip()
    return payload


TASK_TOOLS: list[Tool] = [
    Tool(
        name="list_tasks",
        description=(
            "The user's tasks: given to them (mine), given by them to others (given), or their teams' "
            "(team). Each with status, due (worked out in code), who it's for and who gave it."
        ),
        args_model=ListTasksArgs,
        handler=_list_tasks,
        level=ActionLevel.READ,
        category="tasks",
        progress_label="Checking tasks…",
    ),
    Tool(
        name="assign_task",
        description=(
            "Give someone a task (or the user themself). Look the person up first for their userId. "
            "The API decides whether the user may give that person tasks. Proposed for the user's OK."
        ),
        args_model=AssignTaskArgs,
        handler=_propose_task,
        level=ActionLevel.CHANGE,
        category="tasks",
        progress_label="Preparing it for your OK…",
        approval_action="task.create",
    ),
    Tool(
        name="update_task_status",
        description=(
            "Mark a task done (with an optional note), start it, reopen it or cancel it. "
            "Proposed for the user's OK."
        ),
        args_model=TaskStatusArgs,
        handler=_propose_status,
        level=ActionLevel.CHANGE,
        category="tasks",
        progress_label="Preparing it for your OK…",
        approval_action="task.status",
    ),
]
