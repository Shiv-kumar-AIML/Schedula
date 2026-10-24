"""Teams & people tools — how Pimon resolves "my team" / "the <name> team" / a person."""

from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.agent.policies import ActionLevel
from app.tools.base import Tool, ToolContext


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
    return await ctx.client.list_teams(mine=args.mine)


async def _get_team(ctx: ToolContext, args: GetTeamArgs) -> Any:
    return await ctx.client.get_team(str(args.team_id))


async def _search_members(ctx: ToolContext, args: SearchMembersArgs) -> Any:
    return await ctx.client.list_members(args.query)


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
        description="Find people in the user's organization by name or email.",
        args_model=SearchMembersArgs,
        handler=_search_members,
        level=ActionLevel.READ,
        category="teams",
        progress_label="Looking up people…",
    ),
]
