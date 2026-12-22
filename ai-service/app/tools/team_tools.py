"""Teams & people tools — how Pimon resolves "my team" / "the <name> team" / a person."""

from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.agent.policies import ActionLevel
from app.tools.base import ALREADY_LOOKED_UP, Tool, ToolContext


class ListTeamsArgs(BaseModel):
    mine: bool = Field(
        default=False,
        description=(
            "true = only teams the user belongs to (use for 'my team'); "
            "false = every team in the organization"
        ),
    )
    model_config = ConfigDict(extra="forbid")


class GetTeamArgs(BaseModel):
    team_id: UUID = Field(..., description="Team id from list_teams")
    model_config = ConfigDict(extra="forbid")


class SearchMembersArgs(BaseModel):
    query: str | None = Field(
        default=None, max_length=100, description="Part of a name or email; omit to list everyone"
    )
    model_config = ConfigDict(extra="forbid")


async def _list_teams(ctx: ToolContext, args: ListTeamsArgs) -> Any:
    key = f"list_teams:{args.mine}"
    if key in ctx.seen:
        return {**ctx.seen[key], "note": ALREADY_LOOKED_UP}
    result = await ctx.client.list_teams(mine=args.mine)
    ctx.seen[key] = result
    return result


async def _get_team(ctx: ToolContext, args: GetTeamArgs) -> Any:
    return await ctx.client.get_team(str(args.team_id))


def _is_exact(person: dict[str, Any], query: str) -> bool:
    q = query.strip().lower()
    name = str(person.get("name", "")).lower()
    email_local = str(person.get("email", "")).lower().split("@")[0]
    return q in (name, email_local, str(person.get("email", "")).lower()) or q in name.split()


async def _search_members(ctx: ToolContext, args: SearchMembersArgs) -> Any:
    key = f"search_members:{(args.query or '').strip().lower()}"
    if key in ctx.seen:
        return {**ctx.seen[key], "note": ALREADY_LOOKED_UP}
    result = await ctx.client.list_members(args.query)
    if not args.query:
        ctx.seen[key] = result
        return result
    # The API matches substrings ("Raj" also finds "Suraj"). When someone IS called what was
    # searched, return only them — measured: the model otherwise sometimes merges a partial hit
    # into "two people named Raj". Partial hits are returned only when nobody matches exactly.
    members = [
        {
            **m,
            "match": "exact" if _is_exact(m, args.query) else "partial",
            "isYou": m.get("userId") == ctx.actor.user_id,
        }
        for m in result.get("members", [])
    ]
    exact = [m for m in members if m["match"] == "exact"]
    out: dict[str, Any] = {"members": exact or members}
    if not members:
        # Measured: a plain "not in workspace, carry on" here made the model answer "who leads the
        # <team name>?" with "there is no lead" after searching members for "<team name> lead".
        out["next_step"] = (
            f"No member's name or email matches '{args.query}'. If that was a team or a role (a team's "
            "lead or members), use list_teams / get_team_members instead. If it was a person, they are "
            "not in this workspace: tell the user once, and do the rest of the request without them."
        )
    ctx.seen[key] = out
    return out


TEAM_TOOLS: list[Tool] = [
    Tool(
        name="list_teams",
        description=(
            "List teams in the user's organization with member counts and team leads. "
            "Use to resolve a team the user refers to; if several match, ask which one."
        ),
        args_model=ListTeamsArgs,
        handler=_list_teams,
        level=ActionLevel.READ,
        category="teams",
        progress_label="Looking up teams…",
    ),
    Tool(
        name="get_team_members",
        description="Members of one team: name, email, timezone and team role (LEAD or MEMBER).",
        args_model=GetTeamArgs,
        handler=_get_team,
        level=ActionLevel.READ,
        category="teams",
        progress_label="Checking the team's members…",
    ),
    Tool(
        name="search_members",
        description=(
            "Find people in the user's organization by name or email. If anyone is called exactly what "
            "was searched, only they are returned (match='exact'); otherwise near matches come back "
            "with match='partial'. isYou marks the user themself. Several exact matches: ask which one."
        ),
        args_model=SearchMembersArgs,
        handler=_search_members,
        level=ActionLevel.READ,
        category="teams",
        progress_label="Looking up people…",
    ),
]
