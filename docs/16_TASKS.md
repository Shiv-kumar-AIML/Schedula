# 16 · Tasks

A manager or team lead gives someone work, they mark it done, and the people who care are told.
Decision: D36. Data: `Task` and `TaskComment` in `api/prisma/schema.prisma` (designed in
`15_HR_DATA_MODEL.md`, migration `hr_foundation`). Code: `api/src/services/TaskService.ts`,
`routes/app/tasks.ts`, `web/src/pages/Tasks.tsx`, Pimon's `ai-service/app/tools/task_tools.py`.

## Who may do what

| | Who |
|---|---|
| **Give someone a task** | yourself, always · owner, admin, HR and managers: anyone · a person's manager (`EmployeeProfile.managerId`): their direct reports · a team lead: members of that team |
| **See a task** | the person it's for, whoever gave it, members of its team (team task), the person's manager, workspace managers. Anyone else gets 404 |
| **Edit it** (title, notes, due, priority, person, team) | whoever gave it, or a workspace manager |
| **Start / finish / reopen** | the person it's for, whoever gave it, a workspace manager |
| **Cancel** | whoever gave it, or a workspace manager |
| **Comment** | anyone who can see it |

These rules live only in `TaskService.ts`. The routes and Pimon's approval actions
(`TaskApprovalActions.ts`) both call them. `GET /tasks/:id` returns `canEdit` and
`canUpdateStatus`, so the app only shows the buttons that will work. A team task's person must be
in that team. The database's composite foreign keys refuse a person or team from another company.

## Notifications (bell + push)

| When | Who hears |
|---|---|
| A task is given (or handed to someone new) | the person it's for, unless they gave it to themselves |
| Marked **done** (with an optional note) | whoever gave it, the team's leads (for a team task), and the person's manager |
| Cancelled | the person it was for |
| A comment | the other side (the person it's for, or whoever gave it) |

Every change also pushes `task:changed {taskId}`, so open task lists and Home reload.

## Screens

- **Tasks** `/app/tasks` has three tabs:
  - **My tasks**: given to you.
  - **Given by me**: you gave others.
  - **Team**: tasks on your teams, plus your direct reports' tasks.

  Each tab shows Open or Done. Open tasks are grouped Overdue, Today, Next 7 days, Later and No due
  date. Tick a task to finish it, with Undo. Open a task for its details, status buttons and
  comments. `?task=<id>` opens one, which is how notifications link to it.
- **New task**: title, who it's for (the list shows only people you may assign to), due date,
  team, priority and notes.
- **Home**: a "Your tasks" card with your three soonest open tasks. It's hidden when you have none.

## Pimon

| Tool | Level | What it does |
|---|---|---|
| `list_tasks` | READ | mine / given / team, open / done / all. The due text is worked out in code ("overdue by 2 days") |
| `assign_task` | CHANGE → `task.create` | gives someone a task. It looks the person up first. `due_on` is used only if the user named a day; otherwise the code refuses the proposal |
| `update_task_status` | CHANGE → `task.status` | done (with a note), start, reopen, cancel |

Both changes appear on a confirmation card. The API checks the user's own rights, so if Asha asks
Pimon to give Cara work and Cara isn't her report or on her team, no card appears and Pimon says
why.

Measured live (2026-12-22):
- "give Ben the API docs task by Friday, high priority" → card → Ben has it.
- "what's on my plate?" → listed with "due in 3 days".
- "mark the API docs task done, note: …" → card → done, and Asha is told.

## Tests

- API jest: `tests/app/tasks.test.ts` (15 tests).
- ai-service: `tests/test_task_tools.py`.
- e2e: `e2e/tasks.mjs` (34 checks) and one Pimon check in `pimon.mjs`.
