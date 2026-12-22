"""Leave tools — balances, the company's leave rules, requests, applying (docs/18_LEAVE.md).

Reads run freely. Applying is a CHANGE action: the handler only builds the payload and the API
checks every rule (probation, balance, sandwich, per-period limits, notice) with the user's own
record when the card is made and again on Confirm. Dates are only used when the user named them.
"""

from datetime import date
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.agent.policies import ActionLevel
from app.tools.base import ALREADY_LOOKED_UP, Tool, ToolContext
from app.tools.company_tools import _DAY_GIVEN

DATES_NOT_GIVEN = (
    "The user didn't say which day(s), so nothing was proposed. Ask which dates they want off "
    "(one short question). Never pick dates yourself."
)

_PERIOD = {"MONTH": "month", "QUARTER": "quarter", "HALF_YEAR": "half-year", "YEAR": "year"}
_ACCRUAL = {
    "YEARLY_UPFRONT": "all at the start of the leave year",
    "MONTHLY": "credited monthly",
    "QUARTERLY": "credited quarterly",
    "HALF_YEARLY": "credited every six months",
    "MANUAL": "given by HR",
}


def rules_text(t: dict[str, Any]) -> list[str]:
    """The company's rules for one leave type, in plain words — written in code, not by the model."""
    rules: list[str] = []
    if t.get("unlimited"):
        rules.append("no fixed allowance")
    elif t.get("annualAllowance"):
        how = _ACCRUAL.get(t.get("accrual", ""), "")
        rules.append(f"{t['annualAllowance']:g} days a year, {how}".strip(", "))
    if not t.get("isPaid", True):
        rules.append("unpaid")
    if t.get("allowedDuringProbation") is False:
        rules.append("not during probation")
    if t.get("sandwich"):
        rules.append("sandwich rule: weekends/holidays between leave days count")
    if t.get("limitDays") and t.get("limitPeriod"):
        rules.append(f"at most {t['limitDays']:g} days per {_PERIOD.get(t['limitPeriod'], t['limitPeriod'])}")
    if t.get("maxConsecutiveDays"):
        rules.append(f"at most {t['maxConsecutiveDays']} days in a row")
    if t.get("noticeDays"):
        rules.append(f"apply {t['noticeDays']} days ahead")
    if t.get("carryForwardMax"):
        rules.append(f"up to {t['carryForwardMax']:g} days carry forward")
    if t.get("allowHalfDay") is False:
        rules.append("no half days")
    if t.get("requiresApproval") is False:
        rules.append("no approval needed")
    return rules


class LeaveBalanceArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")


async def _leave_balance(ctx: ToolContext, _args: LeaveBalanceArgs) -> Any:
    key = "leave_balance"
    if key in ctx.seen:
        return {**ctx.seen[key], "note": ALREADY_LOOKED_UP}
    data = await ctx.client.leave_balances()
    types = {t["id"]: t for t in (await ctx.client.leave_types()).get("leaveTypes", [])}
    out: dict[str, Any] = {
        "leave_year": data.get("leaveYear"),
        "types": [
            {
                "leave_type_id": b["leaveType"]["id"],
                "name": b["leaveType"]["name"],
                "available": "no limit" if b["leaveType"].get("unlimited") else b["available"],
                "used": b["used"],
                "pending": b["pending"],
                "next_credit": b.get("nextCredit"),
                "why_lower": b.get("why"),
                "rules": rules_text(types.get(b["leaveType"]["id"], {})),
            }
            for b in data.get("balances", [])
        ],
    }
    if (data.get("employee") or {}).get("onProbationUntil"):
        out["on_probation_until"] = data["employee"]["onProbationUntil"]
    if not out["types"]:
        out["next_step"] = "The company hasn't set up any leave types yet. Say HR sets them up in Settings."
    ctx.seen[key] = out
    return out


class ListLeaveArgs(BaseModel):
    view: Literal["mine", "approvals", "team"] = Field(
        default="mine",
        description=(
            "mine = the user's own; approvals = waiting for the user to decide; team = their reports'"
        ),
    )
    model_config = ConfigDict(extra="forbid")


async def _list_leave(ctx: ToolContext, args: ListLeaveArgs) -> Any:
    key = f"list_leave:{args.view}"
    if key in ctx.seen:
        return {**ctx.seen[key], "note": ALREADY_LOOKED_UP}
    data = await ctx.client.list_leave_requests(args.view)
    requests = [
        {
            "who": "you" if r.get("mine") else r["employee"]["name"],
            "type": r["leaveType"]["name"],
            "from": r["startDate"],
            "to": r["endDate"],
            "days": r["days"],
            "status": r["status"].lower(),
            "approver": r.get("approver"),
        }
        for r in data.get("requests", [])
    ]
    out: dict[str, Any] = {"requests": requests[:30]}
    if not requests:
        out["next_step"] = "There's no leave in this list. Say so plainly."
    ctx.seen[key] = out
    return out


class ApplyLeaveArgs(BaseModel):
    leave_type_id: UUID = Field(..., description="From get_leave_balance")
    start_date: date = Field(..., description="YYYY-MM-DD from the date table — a day the user named")
    end_date: date = Field(..., description="YYYY-MM-DD; same as start_date for one day")
    start_half: bool = Field(default=False, description="True if the first day is only a half day")
    end_half: bool = Field(default=False, description="True if the last day is only a half day")
    reason: str | None = Field(default=None, max_length=500)
    model_config = ConfigDict(extra="forbid")

    @model_validator(mode="after")
    def _order(self) -> "ApplyLeaveArgs":
        if self.end_date < self.start_date:
            raise ValueError("end_date is before start_date")
        return self


async def _propose_leave(ctx: ToolContext, args: ApplyLeaveArgs) -> dict[str, Any]:
    if not (_DAY_GIVEN.search(ctx.user_message) or _DAY_GIVEN.search(ctx.last_reply)):
        return {"error": DATES_NOT_GIVEN}
    payload: dict[str, Any] = {
        "leaveTypeId": str(args.leave_type_id),
        "startDate": args.start_date.isoformat(),
        "endDate": args.end_date.isoformat(),
        "startHalf": args.start_half,
        "endHalf": args.end_half,
    }
    if args.reason:
        payload["reason"] = args.reason.strip()
    return payload


LEAVE_TOOLS: list[Tool] = [
    Tool(
        name="get_leave_balance",
        description=(
            "The user's leave: each leave type with days available, used, pending, the next credit and "
            "the company's rules for it (probation, sandwich, limits, notice) and the leave_type_id."
        ),
        args_model=LeaveBalanceArgs,
        handler=_leave_balance,
        level=ActionLevel.READ,
        category="leave",
        progress_label="Checking your leave…",
    ),
    Tool(
        name="list_leave_requests",
        description=(
            "Leave requests: the user's own (mine), those waiting for the user to approve (approvals), "
            "or their reports' (team)."
        ),
        args_model=ListLeaveArgs,
        handler=_list_leave,
        level=ActionLevel.READ,
        category="leave",
        progress_label="Checking leave requests…",
    ),
    Tool(
        name="apply_leave",
        description=(
            "Apply for leave for the user. Call get_leave_balance first for the leave_type_id. The API "
            "checks every company rule and counts the days (weekends, holidays, sandwich). Proposed for "
            "the user's OK; if a rule blocks it, tell the user the reason it gives."
        ),
        args_model=ApplyLeaveArgs,
        handler=_propose_leave,
        level=ActionLevel.CHANGE,
        category="leave",
        progress_label="Preparing it for your OK…",
        approval_action="leave.apply",
    ),
]
