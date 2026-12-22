"""Company tools — employees, reporting lines and the company's structure (docs/15_HR_DATA_MODEL.md).

READ only, and job facts only: the API's directory never includes personal details (phone,
birthday, emergency contact), so Pimon can't reveal them. Tenure is computed here from the
joining date, in code — never by the model.
"""

import re
from datetime import date
from datetime import date as _date
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.agent.policies import ActionLevel
from app.tools.base import ALREADY_LOOKED_UP, Tool, ToolContext


class FindEmployeesArgs(BaseModel):
    query: str | None = Field(
        default=None,
        max_length=100,
        description="Part of a name, email, employee ID or designation; omit to list everyone",
    )
    needs_review: bool = Field(
        default=False,
        description="true = only people who joined by a join link and whose details HR hasn't confirmed yet",
    )
    model_config = ConfigDict(extra="forbid")


class ReportingLineArgs(BaseModel):
    employee_id: UUID | None = Field(
        default=None,
        description=(
            "Employee id (the 'id' from find_employees). "
            "Omit for the user themself ('my manager', 'who reports to me')."
        ),
    )
    model_config = ConfigDict(extra="forbid")


class NoArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")


_STATUS_TEXT = {
    "INVITED": "hasn't joined yet (joining link sent)",
    "ACTIVE": "works here",
    "NOTICE": "serving notice",
    "EXITED": "has left",
}


def tenure_text(joining: str | None, today: date | None = None) -> str | None:
    """'2 years 3 months', '5 months', '12 days', or 'starts in 4 days' — from the joining date."""
    if not joining:
        return None
    start = date.fromisoformat(joining)
    now = today or date.today()
    days = (now - start).days
    if days < 0:
        return f"starts in {-days} day{'s' if days != -1 else ''}"
    if days < 31:
        return "joined today" if days == 0 else f"{days} day{'s' if days != 1 else ''}"
    months = (now.year - start.year) * 12 + (now.month - start.month) - (1 if now.day < start.day else 0)
    years, rest = divmod(max(months, 1), 12)
    parts = [
        f"{years} year{'s' if years > 1 else ''}" if years else "",
        f"{rest} month{'s' if rest > 1 else ''}" if rest else "",
    ]
    return " ".join(p for p in parts if p)


def _person(e: dict[str, Any], actor_user_id: str) -> dict[str, Any]:
    out: dict[str, Any] = {
        "id": e["id"],
        "name": e.get("name"),
        "employeeId": e.get("employeeCode"),
        "designation": e.get("designation"),
        "department": (e.get("department") or {}).get("name"),
        "office": (e.get("location") or {}).get("name"),
        "manager": (e.get("manager") or {}).get("name"),
        "managerEmployeeId": (e.get("manager") or {}).get("id"),
        "employmentType": e.get("employmentType"),
        "status": _STATUS_TEXT.get(e.get("status", ""), e.get("status")),
        "joiningDate": e.get("joiningDate"),
        "timeAtCompany": tenure_text(e.get("joiningDate")),
        "workEmail": e.get("workEmail"),
        "detailsReviewedByHr": False if e.get("needsReview") else None,
    }
    if e.get("userId") and e.get("userId") == actor_user_id:
        out["isYou"] = True
    return {k: v for k, v in out.items() if v is not None}


async def _find_employees(ctx: ToolContext, args: FindEmployeesArgs) -> Any:
    key = f"find_employees:{(args.query or '').strip().lower()}:{args.needs_review}"
    if key in ctx.seen:
        return {**ctx.seen[key], "note": ALREADY_LOOKED_UP}
    data = await ctx.client.list_employees(args.query, needs_review=args.needs_review)
    people = [_person(e, ctx.actor.user_id) for e in data.get("employees", [])]
    out: dict[str, Any] = {"employees": people[:50]}
    if len(people) > 50:
        out["note"] = f"{len(people)} people match; showing 50. Ask the user to narrow it down."
    if not people:
        out["next_step"] = (
            "Nobody is waiting for HR to review their details. Say so plainly."
            if args.needs_review
            else f"Nobody at the company matches '{args.query}'. Say so once; don't guess a name."
            if args.query
            else "The company has no employee records yet."
        )
    ctx.seen[key] = out
    return out


async def _reporting_line(ctx: ToolContext, args: ReportingLineArgs) -> Any:
    data = await ctx.client.list_employees(None)
    everyone = {e["id"]: e for e in data.get("employees", [])}
    if args.employee_id is None:
        target = next((e for e in everyone.values() if e.get("userId") == ctx.actor.user_id), None)
        if not target:
            return {"error": "The user has no employee record at this company yet."}
    else:
        target = everyone.get(str(args.employee_id))
        if not target:
            return {
                "error": "No employee with that id at this company. Look them up with find_employees first."
            }
    chain: list[dict[str, Any]] = []
    current = target
    seen = {target["id"]}
    while (
        (manager := (current.get("manager") or {}).get("id")) and manager in everyone and manager not in seen
    ):
        seen.add(manager)
        current = everyone[manager]
        chain.append({"name": current.get("name"), "designation": current.get("designation")})
    reports = [
        {
            "name": e.get("name"),
            "designation": e.get("designation"),
            "status": _STATUS_TEXT.get(e.get("status", "")),
        }
        for e in everyone.values()
        if (e.get("manager") or {}).get("id") == target["id"]
    ]
    return {
        "employee": _person(target, ctx.actor.user_id),
        # Nearest first: their manager, then that manager's manager, up to the top.
        "managersUpTheChain": chain,
        "directReports": reports,
        "note": (
            "If managersUpTheChain is empty, nobody is set as their manager "
            "(top of the chart, or not set yet)."
        ),
    }


async def _company_structure(ctx: ToolContext, _args: NoArgs) -> Any:
    if "company_structure" in ctx.seen:
        return {**ctx.seen["company_structure"], "note": ALREADY_LOOKED_UP}
    departments = (await ctx.client.list_departments()).get("departments", [])
    locations = (await ctx.client.list_locations()).get("locations", [])
    names = {d["id"]: d["name"] for d in departments}
    out = {
        "departments": [
            {
                "id": d["id"],
                "name": d["name"],
                "inside": names.get(d.get("parentId") or ""),
                "head": (d.get("head") or {}).get("name"),
                "people": d.get("employeeCount"),
            }
            for d in departments
        ],
        "offices": [
            {
                "id": loc.get("id"),
                "name": loc["name"],
                "city": loc.get("city"),
                "timezone": loc.get("timezone"),
            }
            for loc in locations
        ],
    }
    ctx.seen["company_structure"] = out
    return out


COMPANY_TOOLS: list[Tool] = [
    Tool(
        name="find_employees",
        description=(
            "Look up people at the company: employee ID, designation, department, office, manager, "
            "joining date and time at the company, and whether they've joined yet. Job facts only. "
            "needs_review=true lists who joined by a join link and still waits for HR to "
            "confirm their details."
        ),
        args_model=FindEmployeesArgs,
        handler=_find_employees,
        level=ActionLevel.READ,
        category="company",
        progress_label="Looking up employees…",
    ),
    Tool(
        name="get_reporting_line",
        description=(
            "One employee's managers up to the top of the org chart, and who reports directly to them. "
            "Omit employee_id for the user themself."
        ),
        args_model=ReportingLineArgs,
        handler=_reporting_line,
        level=ActionLevel.READ,
        category="company",
        progress_label="Checking the org chart…",
    ),
    Tool(
        name="get_company_structure",
        description="The company's departments (with heads and headcount) and offices.",
        args_model=NoArgs,
        handler=_company_structure,
        level=ActionLevel.READ,
        category="company",
        progress_label="Reading the company structure…",
    ),
]


# ─── Changes (each proposed for the user's OK — the API checks the user's own permissions) ───

_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
# A day the user named: a date, a weekday or month, "today/tomorrow", or Hinglish "aaj/kal".
_DAY_GIVEN = re.compile(
    r"\b\d{1,2}[/-]\d{1,2}([/-]\d{2,4})?\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}(st|nd|rd|th)?\s+[a-z]{3,9}\b"
    r"|\b(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|next week|next month"
    r"|jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july"
    r"|august|september|october|november|december|aaj|kal|parso)\b",
    re.IGNORECASE,
)
EMAIL_NOT_GIVEN = (
    "The user hasn't given this person's work email, so nothing was proposed. Ask for it (one short "
    "question). Never make an email up from their name."
)
DATE_NOT_GIVEN = (
    "The user hasn't said when this person joins, so nothing was proposed. Ask for the joining date "
    "(one short question). Never assume today."
)

EmploymentType = Literal["FULL_TIME", "PART_TIME", "CONTRACT", "INTERN", "CONSULTANT"]
Role = Literal["MEMBER", "MANAGER", "HR", "ADMIN"]


def _given(ctx: ToolContext, text: str) -> bool:
    """The text appears in what the user wrote this turn or in Pimon's previous reply."""
    needle = text.strip().lower()
    return bool(needle) and (needle in ctx.user_message.lower() or needle in ctx.last_reply.lower())


def _drop_none(d: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in d.items() if v is not None}


class AddEmployeeArgs(BaseModel):
    first_name: str = Field(..., min_length=1, max_length=80)
    last_name: str = Field(default="", max_length=80)
    work_email: str = Field(..., max_length=254, description="Exactly as the user gave it")
    joining_date: _date = Field(..., description="YYYY-MM-DD, from the date table; only a date the user gave")
    designation: str | None = Field(default=None, max_length=120)
    employee_code: str | None = Field(default=None, max_length=40, description="Their employee ID, if given")
    department_id: UUID | None = Field(default=None, description="From get_company_structure")
    manager_employee_id: UUID | None = Field(default=None, description="Manager's id from find_employees")
    office_id: UUID | None = Field(default=None, description="From get_company_structure")
    employment_type: EmploymentType = "FULL_TIME"
    probation_ends_on: _date | None = None
    team_ids: list[UUID] = Field(default_factory=list, max_length=10, description="From list_teams")
    role: Role = Field(default="MEMBER", description="Workspace role; MEMBER unless the user says otherwise")
    model_config = ConfigDict(extra="forbid")


async def _propose_employee(ctx: ToolContext, args: AddEmployeeArgs) -> dict[str, Any]:
    email = args.work_email.strip().lower()
    if not _EMAIL.fullmatch(email) or not _given(ctx, email):
        return {"error": EMAIL_NOT_GIVEN}
    if not _DAY_GIVEN.search(ctx.user_message) and not _DAY_GIVEN.search(ctx.last_reply):
        return {"error": DATE_NOT_GIVEN}
    return _drop_none(
        {
            "firstName": args.first_name.strip(),
            "lastName": args.last_name.strip(),
            "workEmail": email,
            "joiningDate": args.joining_date.isoformat(),
            "designation": args.designation,
            "employeeCode": args.employee_code,
            "departmentId": str(args.department_id) if args.department_id else None,
            "managerId": str(args.manager_employee_id) if args.manager_employee_id else None,
            "locationId": str(args.office_id) if args.office_id else None,
            "employmentType": args.employment_type,
            "probationEndsOn": args.probation_ends_on.isoformat() if args.probation_ends_on else None,
            "teamIds": [str(t) for t in args.team_ids],
            "role": args.role,
        }
    )


class UpdateEmployeeArgs(BaseModel):
    employee_id: UUID = Field(..., description="From find_employees")
    designation: str | None = Field(default=None, max_length=120)
    department_id: UUID | None = None
    manager_employee_id: UUID | None = None
    office_id: UUID | None = None
    employment_type: EmploymentType | None = None
    employee_code: str | None = Field(default=None, max_length=40)
    joining_date: _date | None = None
    probation_ends_on: _date | None = None
    model_config = ConfigDict(extra="forbid")


async def _propose_update(ctx: ToolContext, args: UpdateEmployeeArgs) -> dict[str, Any]:
    changes = _drop_none(
        {
            "designation": args.designation,
            "departmentId": str(args.department_id) if args.department_id else None,
            "managerId": str(args.manager_employee_id) if args.manager_employee_id else None,
            "locationId": str(args.office_id) if args.office_id else None,
            "employmentType": args.employment_type,
            "employeeCode": args.employee_code,
            "joiningDate": args.joining_date.isoformat() if args.joining_date else None,
            "probationEndsOn": args.probation_ends_on.isoformat() if args.probation_ends_on else None,
        }
    )
    if not changes:
        return {"error": "Nothing to change. Ask the user what to change."}
    return {"employeeId": str(args.employee_id), **changes}


class EmployeeIdArgs(BaseModel):
    employee_id: UUID = Field(..., description="From find_employees")
    model_config = ConfigDict(extra="forbid")


async def _propose_resend(_ctx: ToolContext, args: EmployeeIdArgs) -> dict[str, Any]:
    return {"employeeId": str(args.employee_id)}


class AddDepartmentArgs(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    parent_department_id: UUID | None = Field(default=None, description="To put it inside another one")
    head_employee_id: UUID | None = None
    model_config = ConfigDict(extra="forbid")


async def _propose_department(_ctx: ToolContext, args: AddDepartmentArgs) -> dict[str, Any]:
    return _drop_none(
        {
            "name": args.name.strip(),
            "parentId": str(args.parent_department_id) if args.parent_department_id else None,
            "headId": str(args.head_employee_id) if args.head_employee_id else None,
        }
    )


class AddOfficeArgs(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    city: str | None = Field(default=None, max_length=80)
    timezone: str | None = Field(default=None, max_length=64, description="IANA, e.g. Asia/Kolkata")
    model_config = ConfigDict(extra="forbid")


async def _propose_office(_ctx: ToolContext, args: AddOfficeArgs) -> dict[str, Any]:
    return _drop_none({"name": args.name.strip(), "city": args.city, "timezone": args.timezone})


class CompanySettingsArgs(BaseModel):
    name: str | None = Field(
        default=None,
        min_length=2,
        max_length=120,
        description="The company's new name, only if the user asked to rename it",
    )
    leave_year_start_month: int | None = Field(default=None, ge=1, le=12, description="1 = January")
    weekend_days: list[int] | None = Field(default=None, description="0 = Sunday … 6 = Saturday")
    timezone: str | None = Field(default=None, max_length=64)
    model_config = ConfigDict(extra="forbid")


async def _propose_settings(_ctx: ToolContext, args: CompanySettingsArgs) -> dict[str, Any]:
    out = _drop_none(
        {
            "name": args.name,
            "leaveYearStartMonth": args.leave_year_start_month,
            "weekendDays": args.weekend_days,
            "timezone": args.timezone,
        }
    )
    return out or {"error": "Nothing to change. Ask the user which setting."}


class CreateTeamArgs(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=500)
    member_user_ids: list[UUID] = Field(
        default_factory=list, max_length=100, description="userId values from a lookup"
    )
    model_config = ConfigDict(extra="forbid")


async def _propose_team(_ctx: ToolContext, args: CreateTeamArgs) -> dict[str, Any]:
    return _drop_none(
        {
            "name": args.name.strip(),
            "description": args.description,
            "memberIds": [str(u) for u in args.member_user_ids],
        }
    )


class AddTeamMembersArgs(BaseModel):
    team_id: UUID = Field(..., description="From list_teams")
    user_ids: list[UUID] = Field(..., min_length=1, max_length=100, description="userId values from a lookup")
    model_config = ConfigDict(extra="forbid")


async def _propose_members(_ctx: ToolContext, args: AddTeamMembersArgs) -> dict[str, Any]:
    return {"teamId": str(args.team_id), "userIds": [str(u) for u in args.user_ids]}


class JoinLinkArgs(BaseModel):
    label: str | None = Field(
        default=None, max_length=80, description="Optional name, e.g. '<team name> — <batch>'"
    )
    expires_in_days: int = Field(default=3, ge=1, le=3, description="At most 3 days")
    max_uses: int | None = Field(
        default=None, ge=1, le=5000, description="Only if the user gave a number of people"
    )
    model_config = ConfigDict(extra="forbid")


async def _propose_join_link(_ctx: ToolContext, args: JoinLinkArgs) -> dict[str, Any]:
    return _drop_none(
        {
            "label": args.label.strip() if args.label else None,
            "expiresInDays": args.expires_in_days,
            "maxUses": args.max_uses,
        }
    )


_FOR_OK = "Preparing it for your OK…"
# Who does what (D38): people operations are HR's, admins' and the owner's; creating teams also a
# manager's. Adding people to a team is left to the API (a team's lead may, too).
PEOPLE_ADMINS = frozenset({"OWNER", "ADMIN", "HR"})
TEAM_CREATORS = frozenset({"OWNER", "ADMIN", "HR", "MANAGER"})

COMPANY_TOOLS += [
    Tool(
        name="create_join_link",
        description=(
            "Make ONE company join link to post in a group, for adding many people at once: everyone on "
            "the company email domain who opens it joins and fills in their own job details, which HR "
            "reviews. Use this (not add_employee) when the user wants to add a whole team or batch. The "
            "link appears on the card after Confirm."
        ),
        args_model=JoinLinkArgs,
        handler=_propose_join_link,
        level=ActionLevel.CHANGE,
        category="company",
        progress_label="Preparing it for your OK…",
        approval_action="join_link.create",
        roles=PEOPLE_ADMINS,
        plain="making company join links",
    ),
    Tool(
        name="add_employee",
        description=(
            "Add a new employee and make their joining link (HR/admin/owner only — the API checks). "
            "Needs their name, the work email the user gave, and the joining date the user gave. Look up "
            "department/office ids (get_company_structure), the manager's id (find_employees) and team ids "
            "(list_teams) first. Proposes it for the user's OK; the link appears after they confirm."
        ),
        args_model=AddEmployeeArgs,
        handler=_propose_employee,
        level=ActionLevel.CHANGE,
        category="company",
        progress_label=_FOR_OK,
        approval_action="employee.create",
        roles=PEOPLE_ADMINS,
        plain="adding employees",
    ),
    Tool(
        name="update_employee",
        description=(
            "Change someone's job details: designation, department, manager, office, type, ID, dates."
        ),
        args_model=UpdateEmployeeArgs,
        handler=_propose_update,
        level=ActionLevel.CHANGE,
        category="company",
        progress_label=_FOR_OK,
        approval_action="employee.update",
        roles=PEOPLE_ADMINS,
        plain="changing someone's job details",
    ),
    Tool(
        name="resend_joining_link",
        description="A new joining link for someone who hasn't joined yet (their old link stops working).",
        args_model=EmployeeIdArgs,
        handler=_propose_resend,
        level=ActionLevel.CHANGE,
        category="company",
        progress_label=_FOR_OK,
        approval_action="employee.resend_link",
        roles=PEOPLE_ADMINS,
        plain="sending joining links",
    ),
    Tool(
        name="add_department",
        description="Add a department, optionally inside another one and with a head.",
        args_model=AddDepartmentArgs,
        handler=_propose_department,
        level=ActionLevel.CHANGE,
        category="company",
        progress_label=_FOR_OK,
        approval_action="department.create",
        roles=PEOPLE_ADMINS,
        plain="adding departments",
    ),
    Tool(
        name="add_office",
        description="Add an office (or 'Remote') with its city and timezone.",
        args_model=AddOfficeArgs,
        handler=_propose_office,
        level=ActionLevel.CHANGE,
        category="company",
        progress_label=_FOR_OK,
        approval_action="location.create",
        roles=PEOPLE_ADMINS,
        plain="adding offices",
    ),
    Tool(
        name="change_company_settings",
        description=(
            "Rename the company, or change when the leave year starts, the weekend days, "
            "or the company timezone."
        ),
        args_model=CompanySettingsArgs,
        handler=_propose_settings,
        level=ActionLevel.CHANGE,
        category="company",
        progress_label=_FOR_OK,
        approval_action="company.settings",
        roles=PEOPLE_ADMINS,
        plain="changing company settings",
    ),
    Tool(
        name="create_team",
        description=(
            "Create a team with the user as its lead, optionally with members (their userId from a lookup)."
        ),
        args_model=CreateTeamArgs,
        handler=_propose_team,
        level=ActionLevel.CHANGE,
        category="teams",
        progress_label=_FOR_OK,
        approval_action="team.create",
        roles=TEAM_CREATORS,
        plain="creating teams",
    ),
    Tool(
        name="add_team_members",
        description="Add people to an existing team (team id from list_teams; userId from a lookup).",
        args_model=AddTeamMembersArgs,
        handler=_propose_members,
        level=ActionLevel.CHANGE,
        category="teams",
        progress_label=_FOR_OK,
        approval_action="team.add_members",
    ),
]
