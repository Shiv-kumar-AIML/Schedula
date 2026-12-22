from datetime import date

import pytest

from app.tools.base import ToolContext
from app.tools.task_tools import (
    DUE_NOT_GIVEN,
    AssignTaskArgs,
    ListTasksArgs,
    TaskStatusArgs,
    _list_tasks,
    _propose_status,
    _propose_task,
    due_text,
)

PERSON = "11111111-1111-4111-8111-111111111111"
TASK = "22222222-2222-4222-8222-222222222222"


def test_due_dates_are_worked_out_in_code():
    today = date(2027, 1, 6)
    assert due_text("2027-01-04", "TODO", today) == "overdue by 2 days"
    assert due_text("2027-01-06", "IN_PROGRESS", today) == "due today"
    assert due_text("2027-01-07", "TODO", today) == "due tomorrow"
    assert due_text("2027-01-11", "TODO", today) == "due in 5 days (2027-01-11)"
    assert due_text("2027-01-04", "DONE", today) == "was due 2027-01-04"
    assert due_text(None, "TODO", today) is None


@pytest.mark.asyncio
async def test_a_task_gets_a_due_date_only_when_the_user_named_a_day(actor):
    args = AssignTaskArgs(title="<task>", assignee_user_id=PERSON, due_on="2027-01-08")
    ctx = ToolContext(actor=actor, client=None, user_message="give <person> the <task>")
    assert (await _propose_task(ctx, args))["error"] == DUE_NOT_GIVEN
    ctx = ToolContext(actor=actor, client=None, user_message="give <person> the <task> by friday")
    out = await _propose_task(ctx, args)
    assert out == {"title": "<task>", "assigneeUserId": PERSON, "priority": "MEDIUM", "dueOn": "2027-01-08"}
    # No due date at all is fine.
    no_due = AssignTaskArgs(title="<task>", assignee_user_id=PERSON)
    assert "dueOn" not in await _propose_task(ToolContext(actor=actor, client=None, user_message="x"), no_due)


@pytest.mark.asyncio
async def test_status_payload(actor):
    out = await _propose_status(
        ToolContext(actor=actor, client=None), TaskStatusArgs(task_id=TASK, status="DONE", note="shared")
    )
    assert out == {"taskId": TASK, "status": "DONE", "note": "shared"}


@pytest.mark.asyncio
async def test_list_tasks_says_for_whom_and_from_whom(actor):
    class Client:
        calls = 0

        async def list_tasks(self, view, status):
            Client.calls += 1
            return {
                "tasks": [
                    {
                        "id": TASK,
                        "title": "<task>",
                        "status": "TODO",
                        "priority": "HIGH",
                        "dueOn": None,
                        "mine": True,
                        "givenByMe": False,
                        "assignee": {"name": "<you>"},
                        "createdBy": {"name": "<manager>"},
                        "team": None,
                        "commentCount": 0,
                    }
                ]
            }

    ctx = ToolContext(actor=actor, client=Client(), user_message="")
    out = await _list_tasks(ctx, ListTasksArgs())
    assert out["tasks"][0]["for"] == "you" and out["tasks"][0]["from"] == "<manager>"
    await _list_tasks(ctx, ListTasksArgs())
    assert Client.calls == 1


def test_task_questions_get_the_task_tools():
    from app.agent.tool_planner import select_tools

    names = {t.name for t in select_tools("give <person> the Q4 report by friday")}
    assert {"assign_task", "search_members"} <= names
    assert "list_tasks" in {t.name for t in select_tools("what's on my plate?")}
