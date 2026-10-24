# Tools

## Adding a tool

1. Add the API endpoint first (route + service + Swagger + tests). The tool only calls it.
2. Add a `BusinessClient` method for it.
3. In `app/tools/<module>_tools.py`, define:
   - a Pydantic args model with `extra="forbid"`, plus `UUID` types for ids that end up in URLs;
   - an async handler `(ctx, args)` that only calls `ctx.client`;
   - a `Tool(...)` with `level`, `category` and `progress_label`.
4. Register it in `app/tools/registry.py`. For a new category, add keywords in
   `agent/tool_planner.py`.
5. Write tests: args validation, and the handler against an `httpx.MockTransport` API.

## Action levels

| Level | Examples | Runs |
|---|---|---|
| READ | list teams, read availability | freely, in parallel |
| DRAFT | draft an agenda | freely, in parallel |
| CHANGE | create a meeting or task, send an invite | needs approval |
| SENSITIVE | cancel important meetings, change access | stronger approval |

The approval flow (durable `approval_requests` bound to the exact operation) is the next piece
to build. Until it exists, `execute_tool` refuses CHANGE and SENSITIVE tools and tells the model
not to claim the action happened.

## Current tools

| Tool | Level | Calls |
|---|---|---|
| `list_teams` | READ | `GET /teams[?mine=true]` |
| `get_team_members` | READ | `GET /teams/{id}` |
| `search_members` | READ | `GET /members[?q=]` |
