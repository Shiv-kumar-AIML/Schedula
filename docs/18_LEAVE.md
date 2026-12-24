# 18 · Leave

Every company runs leave its own way, so in Skedula HR sets the rules, per company. The code
counts and checks everything; neither the person nor Pimon works out a balance by hand.
Decision: D40. Data: `LeaveType`, `LeaveRequest`, `LeaveLedgerEntry` and `Holiday` (designed in
`15_HR_DATA_MODEL.md` §4; migrations `hr_foundation`, `leave_rules` and
`leave_cancel_keeps_decision`). Code: `api/src/services/LeaveService.ts`, `routes/app/leave.ts`,
the holidays routes in `routes/app/company.ts`, Pimon's `LeaveApprovalActions.ts` and
`ai-service/app/tools/leave_tools.py`, and on the web `pages/Leave.tsx` plus
Settings → Leave policy (`components/settings/LeaveSection.tsx`).

## What HR sets (Settings → Leave policy)

Each leave type (Casual, Sick, Earned, Loss of pay, Comp off… HR names them; the presets are
only starting points) has its own rules:

| Rule | Field | Example |
|---|---|---|
| Days a year | `annualAllowance` | 12 |
| How it's credited | `accrual`: all at the start of the year, monthly, quarterly, every six months, or only by HR (`MANUAL`, e.g. comp-off) | 15 a year, quarterly → 3.75 → credited 4, 4, 3.5, 3.5 (half days, running total, never more than the year) |
| Prorate for joiners | `prorate` | someone joining in the 7th month gets half; the joining month counts if they joined by the 15th |
| Unlimited (no balance) | `unlimited` | loss of pay: always allowed, every day counted |
| Paid | `isPaid` | |
| Allowed during probation | `allowedDuringProbation` | many companies give no casual/earned leave on probation (`EmployeeProfile.probationEndsOn`) |
| Only after N days of service | `minTenureDays` | earned leave after 1 year = 365 |
| Who it applies to | `employmentTypes` (empty = everyone) | interns don't get earned leave |
| At most N days per month / quarter / half-year / year | `limitDays` + `limitPeriod` (both or neither, CHECK) | "2 casual leaves a month" |
| Longest single leave | `maxConsecutiveDays` | |
| Notice | `noticeDays` | apply 7 days ahead |
| Carry forward | `carryForwardMax` | the rest expires at year end |
| Weekends in between count (the "sandwich rule") | `sandwich` | Fri + Mon off → Sat and Sun count too; also across two back-to-back requests |
| Half days | `allowHalfDay` | |
| Can go negative | `allowNegative` | borrowing from future credits |
| Needs approval | `requiresApproval` | off → booked straight away (e.g. sick leave), the manager is told |

Company-wide: the leave year start month and the weekend (Settings → General), and **holidays**
(Settings → Leave policy; company-wide or one office; optional holidays still count as leave).
A type is archived, never deleted, so past leave keeps its name.

## The joining date

Proration, minimum service and the next credit all use `EmployeeProfile.joiningDate`. Records made
automatically start with the day the person arrived in Skedula and `joiningDateConfirmed = false`;
the person is asked for their real first day (onboarding, Home, Settings → Profile) and HR can set
it any time (D41). The balance card says why a credit is low (`why`) and shows the next credit,
even when it falls in the next leave year.

## Counting a leave (code only)

`countLeave` counts working days between the two dates: the company weekend and the person's
(non-optional) holidays are skipped, and half days are 0.5. With the sandwich rule, weekends and
holidays **between** leave days count, inside the request and in the gap to the person's own
pending/approved leave right before or after it, but not next to a half day. A request made only
of off days is refused. `days` and `sandwichDays` are stored when applying, so a holiday added
later doesn't rewrite past leave.

## Balances

Balances come from the append-only ledger (`15_HR_DATA_MODEL.md` §4). Credits are written when a
balance is first read in a period (`ensureLedger`, idempotent keys
`accrual:<type>:<employee>:<year>:<period>`, safe on two instances). Carry-forward and expiry are
written when a new leave year is first read. `available` = balance − pending requests. A leave
later in the year may use credits that arrive before it starts.

## Checks when applying (`quoteLeave`)

Archived type · the person's status and employment type · half day allowed · probation · minimum
service · notice · at most 30 days back-dated · not across leave years · longest leave · the
per-period limit (counting used and pending) · balance (unless negative is allowed or unlimited) ·
no overlap (also an exclusion constraint). The same quote drives the live preview in the Apply
dialog, the real apply, and Pimon's card. Each problem is a plain sentence.

## Who may do what

| | Who |
|---|---|
| Apply, see own balances and requests | everyone (on their own record) |
| Approve / decline | the person's manager at the time they applied (`approverUserId`); people admins (owner, admin, HR) for anyone. Never your own leave. When there is no manager, people admins are asked |
| Cancel | the person while it's pending or hasn't started; people admins any time. An approved leave cancelled gets a `REVERSAL` row |
| See someone's balance | the person, their manager, people admins. Anyone else 404 |
| Everyone's requests (`view=all`), leave types, holidays, adjustments | people admins |

## Notifications and realtime

`leave.requested` (the approver; must act), `leave.decided` (the person; also "X is off" to the
manager when no approval was needed), `leave.cancelled`, `leave.adjusted`. Every change emits
`leave:changed` `{id}` to the people involved; the Leave page reloads.

## Pimon

`get_leave_balance` (each type's available/used/pending, next credit and the rules in words,
written in code), `list_leave_requests` (mine / approvals / team) and `apply_leave` (CHANGE →
approval `leave.apply`). Applying only uses days the user named. The API runs the full quote on the
card and again on Confirm; a rule that blocks it comes back as the reason. Pimon can't approve
leave or change rules.

## API

| Method | Path | |
|---|---|---|
| GET | `/leave/types` (`?all=true` for archived, people admins) | the company's leave types and rules |
| POST · PUT · PATCH | `/leave/types`, `/leave/types/:id`, `/leave/types/:id {archived}` | people admins |
| GET | `/leave/balances?employeeId` | balances for this leave year |
| GET | `/leave/ledger?leaveTypeId&employeeId` | the ledger lines behind a balance |
| POST | `/leave/quote` | count + problems, nothing saved |
| GET · POST | `/leave/requests?view=mine\|approvals\|team\|all` | list (with `approvalsWaiting`) · apply |
| POST | `/leave/requests/:id/decision {approve, note}` · `/leave/requests/:id/cancel` | |
| POST | `/leave/adjustments {employeeId, leaveTypeId, days, note}` | people admins |
| GET · POST · DELETE | `/company/holidays?year`, `/company/holidays/:id` | list (everyone) · add/remove (people admins) |
