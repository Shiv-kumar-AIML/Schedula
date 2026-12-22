# 15 · HR data model (company, employees, tasks, leave, policies)

Skedula is becoming a company-management platform: each company that signs up gets its own
workspace with its employees, org tree, tasks, leave, policies and company calendar. This
document is the database design for that. The schema is in `api/prisma/schema.prisma` (section
"HR"), and the migration is `20261222090000_hr_foundation`. Decision: D33.

## 1. No mixing between companies

A company's data must never show up in another company. This is enforced in three layers. The
first two are in the database, so a bug in the code still can't mix data.

| Layer | What it does | Where |
|---|---|---|
| **1. Composite foreign keys** | Every reference to another company-owned row includes `organizationId`: `(organizationId, managerId) → EmployeeProfile(organizationId, id)`. Postgres refuses a manager, department, team, leave type, approver or assignee from another company. | every HR model |
| **2. References to people go through membership** | A task assignee, leave approver, comment author or notification recipient is `(organizationId, userId) → OrganizationMembership`. The person must be a member of **this** company. | `Task`, `LeaveRequest`, `TaskComment`, `Notification`, `PolicyAcknowledgement`, `EmployeeProfile.userId` |
| **3. Scoped queries** | Every query filters by `req.user.organizationId`. An id from another company reads as 404. | API services (CLAUDE.md) |

Every HR table has `organizationId NOT NULL`, and every index starts with it.

I tested these rules directly against the database, with no API involved. Postgres refused every
one of these:

- a manager from another company
- a task for someone outside the company
- a task on another company's team
- leave on another company's leave type
- an employee record for someone who isn't a member
- a notification to someone outside the company
- being your own manager
- two overlapping leave requests
- a duplicate employee code that differs only in case
- a task marked DONE with no completion time

Deleting a whole company still removes all its rows.

**Not done yet: Postgres row-level security (RLS).** RLS would make the database filter every
query by company, as a fourth layer. It needs the API to set the company on every database
transaction, and ai-service would need a separate database role. We'll add it when we move to a
production database role (see §9).

## 2. Entities

```
Organization ─┬─ Department (tree: parentId, headId → EmployeeProfile)
              ├─ WorkLocation ── Holiday (locationId null = every office)
              ├─ EmployeeProfile ─┬─ manager → EmployeeProfile        (the org tree)
              │   (one per person │─ membership → OrganizationMembership (once they join)
              │    per company)   ├─ EmployeePersonal (1:1, self-maintained, private)
              │                   ├─ LeaveRequest ── LeaveLedgerEntry
              │                   └─ Invitation (joining link) ── InvitationTeam → Team
              ├─ Task ── TaskComment          (assignee/creator → membership, team → Team)
              ├─ LeaveType (rules) ── LeaveLedgerEntry / LeaveRequest
              ├─ CompanyPolicy ── PolicyAcknowledgement (per version)
              └─ Notification (the in-app bell)
```

| Table | Purpose | Key rules |
|---|---|---|
| `Department` | The formal company structure on the org chart. Teams are working groups. | name unique per company (case-insensitive); can't be its own parent |
| `WorkLocation` | An office, or "Remote", with a timezone | name unique per company |
| `EmployeeProfile` | The company's record of a person: employee ID, designation, department, manager, location, employment type, status, joining/probation/exit dates | `employeeCode` and `workEmail` unique per company; email stored lower-case; can't be own manager; exit and probation dates not before joining |
| `EmployeePersonal` | Phone, personal email, date of birth, address, emergency contact, bio, skills | Readable only by the person and HR/admins. A separate table, so the org-tree query can't leak it |
| `Invitation.employeeId` + `InvitationTeam` | The joining link for one employee record, and the teams it adds them to | always single-use, sent to the work email |
| `Task`, `TaskComment` | Work given by a manager or lead; the employee marks it done | `DONE` ⇔ `completedAt` set |
| `LeaveType` | The company's leave rules (§4) | code unique per company (case-insensitive); amounts never negative |
| `LeaveLedgerEntry` | Append-only balance ledger (§4) | `days ≠ 0`; automatic rows idempotent |
| `LeaveRequest` | A leave application and its decision | no overlap (exclusion constraint); `endDate ≥ startDate`; decided ⇔ `decidedAt` |
| `CompanyPolicy`, `PolicyAcknowledgement` | Policy documents. Editing a published policy bumps `version`, so people acknowledge the new version | one acknowledgement per person per version |
| `Holiday` | The company calendar's holidays, all offices or one office, optional or not | one per name per day per location |
| `EmployeeProfile.joiningDateConfirmed` | false while the joining date is only the day they arrived in Skedula (D41) | set true by the person (once) or HR |
| `Notification` | "Asha marked the Q4 report done", "Your leave was approved" | written by the route that made the change, then pushed over the socket |

**New fields on existing tables:**

- `Organization.leaveYearStartMonth` (1–12; April is 4) and `Organization.weekendDays`.
- The new role `HR` in `OrganizationRole`.
- `@@unique([organizationId, id])` on `Team` and `Invitation`, so other tables can point at them
  with composite keys.

## 3. Employee lifecycle and the joining link

1. **HR adds an employee.** This creates an `EmployeeProfile` with status `INVITED` and no
   `userId`, holding the employee ID, designation, manager, department and joining date. It also
   creates an `Invitation` with `employeeId` set, sent to their work email, plus `InvitationTeam`
   rows for the teams HR picked. The workspace's email-domain lock (D23) applies as usual.
2. **The employee opens the link and signs in** with Google or Microsoft. In one transaction:
   - a membership is created
   - `EmployeeProfile.userId` is set and the status becomes `ACTIVE`
   - the team memberships are created
   - the invitation is marked accepted

   They land straight in their team.
3. **The employee maintains `EmployeePersonal` themselves.** HR edits the job fields.
4. **Leaving:** status becomes `NOTICE`, then `EXITED` with an `exitDate`, and the membership is
   deactivated. Records are **never deleted**, so leave history and tasks stay explainable.

Anyone who joins a workspace without HR (auto-join, a plain invite) also gets an
`EmployeeProfile`; the migration backfilled one for every existing member. `employeeCode` stays
empty until HR sets it.

**Tenure is never stored.** It is always calculated from `joiningDate`, so a rule like "after one
year" is never out of date.

The DB refuses "own manager". Longer loops (A → B → A) are refused in `EmployeeService`, which
walks up the manager chain before saving. Department parents get the same check.

## 4. Leave

**Rules live in `LeaveType`, per company:**

| Field | Meaning |
|---|---|
| `annualAllowance` | days per year |
| `accrual` | `YEARLY_UPFRONT`, `MONTHLY`, `QUARTERLY`, `HALF_YEARLY` or `MANUAL` (e.g. comp-off); `prorate` for joiners |
| `unlimited`, `isPaid` | no balance (loss of pay); paid or not |
| `allowedDuringProbation` | leave on probation or not |
| `limitDays` + `limitPeriod` | at most N days per `MONTH`/`QUARTER`/`HALF_YEAR`/`YEAR` (both or neither, CHECK) |
| `sandwich` | weekends/holidays between leave days count |
| `requiresApproval` | off = approved on apply |
| `minTenureDays` | eligibility; "after one year" is 365 |
| `carryForwardMax` | most unused days carried into the next leave year |
| `allowHalfDay`, `allowNegative` | allowed or not |
| `maxConsecutiveDays` | longest single leave |
| `noticeDays` | how far ahead to apply |
| `employmentTypes` | who it applies to; empty means everyone |
| `archivedAt` | archived instead of deleted |

**Balances are a ledger, not a number that gets overwritten.** A balance is
`SUM(days)` over `LeaveLedgerEntry` for (employee, type, leave year):

- grants, accruals and carry-forward are positive
- `USED` and `EXPIRED` are negative
- a mistake is fixed with an `ADJUSTMENT` or `REVERSAL` row

Rows are never edited, so every balance can be explained line by line. Scheduled jobs (monthly
accrual, year-end carry-forward and expiry) write rows with an `idempotencyKey` such as
`accrual:<type>:<employee>:2027-01`, unique per company. That makes them safe to run twice or on
two API instances (CLAUDE.md job rule).

**A request's life:**

1. **Apply.** Code counts the days: weekends (`Organization.weekendDays`) and that office's
   holidays are excluded, and half days count 0.5. It then checks eligibility, notice, the
   longest allowed leave and the balance (minus other pending requests). The request is saved as
   `PENDING`, and `approverUserId` is the employee's manager at that moment.
2. **Approve.** The status becomes `APPROVED` and a `USED` ledger row is written in the same
   transaction. **Reject** sets `REJECTED`; no ledger row is written.
3. **Cancel.** The status becomes `CANCELLED`. If it was already approved, a `REVERSAL` row gives
   the days back.

`sandwichDays` (CHECK `0 ≤ sandwichDays < days`) records how many counted days were weekends or holidays. A `CANCELLED` request keeps its `decidedAt` if it had been decided (`LeaveRequest_decision_check`: PENDING has none, APPROVED/REJECTED have one). Full rules: `18_LEAVE.md`.

Two pending or approved requests for one person can never overlap. A Postgres **exclusion
constraint** enforces this, so two requests sent at the same moment can't both get in. `days` is
stored at apply time, so adding a holiday later doesn't rewrite past leave.

## 5. Tasks and notifications

- A manager or team lead creates a `Task` for a member (`assigneeUserId`), optionally on a team.
- The assignee moves it from `TODO` to `IN_PROGRESS` to `DONE`, with an optional
  `completionNote`.
- On `DONE`, the route writes a `Notification` for the creator and, for a team task, for the
  team's leads. It then calls `emitToUsers`, following the push-only realtime rule.
- The same pattern applies to `leave.requested`, `leave.decided` and `policy.published`.

## 6. Roles (starting defaults)

| Action | Owner/Admin | HR | Manager / team lead | Member |
|---|---|---|---|---|
| Add employees, send joining links, edit job fields | ✅ | ✅ | ❌ | ❌ |
| See the org tree and people's job info | ✅ | ✅ | ✅ | ✅ |
| See personal details (`EmployeePersonal`) | ✅ | ✅ | ❌ | own only |
| Leave types, holidays, policies | ✅ | ✅ | ❌ | ❌ |
| Approve leave | ✅ | ✅ (any) | their reports | ❌ |
| Assign tasks | ✅ | ✅ | their reports / team | ❌ |
| Mark own task done, apply leave, edit own personal details | ✅ | ✅ | ✅ | ✅ |

Pimon can do any of these **for** the person, and only with that person's permissions. Changes
go through approval cards (CLAUDE.md "Action levels"); the internal key can only propose.

## 7. Guarantees the database enforces

These are written by hand in the migration, because Prisma can't express them. Prisma also
leaves them alone in later migrations: after applying, `migrate diff` showed no drift.

| Rule | Constraint |
|---|---|
| leave year month is 1–12; weekend days are 0–6 | CHECK |
| work email is lower-case; nobody is their own manager; dates in order; an `INVITED` record has no account yet | CHECK |
| employee codes, department names and leave codes are unique regardless of case | unique expression indexes |
| leave amounts are never negative; a ledger row is never 0 | CHECK |
| a leave request has a valid range and positive days; decided ⇔ `decidedAt` | CHECK |
| no overlapping pending/approved leave per employee | `EXCLUDE USING gist` (extension `btree_gist`) |
| a task is `DONE` ⇔ `completedAt` is set | CHECK |
| one holiday per name per day per location | unique expression index |

**Delete behaviour:**

- Composite references use `NO ACTION`, so deleting one row never silently wipes HR history.
  Records are ended by status (`EXITED`, `ARCHIVED`, `archivedAt`) instead.
- Deleting an organization still cascades everything through each row's `organization`
  relation.
- A user who has an employee record can't be hard-deleted while that membership exists.
  Deactivate them instead.

## 8. Build order (matches the agreed plan)

| Step | Builds on these tables |
|---|---|
| 1. Employees, company section (org tree), joining link, HR role ✅ | `EmployeeProfile`, `EmployeePersonal`, `Department`, `WorkLocation`, `Invitation.employeeId`, `InvitationTeam` |
| 2. Tasks and notifications | `Task`, `TaskComment`, `Notification` |
| 3. Leave and policies | `LeaveType`, `LeaveLedgerEntry`, `LeaveRequest`, `CompanyPolicy`, `PolicyAcknowledgement` |
| 4. Company calendar | `Holiday`, plus approved leave and `CalendarEntry` |

All tables exist now, so later steps add API routes and screens without reshaping the data.

## 9. Built: step 1, employees and onboarding (2026-12-22, D34)

The onboarding design (`claude.ai` artifact "Skedula onboarding design") is built:

- **Company setup** `/app/company/setup`: company basics, offices, departments (with
  sub-departments), leave year, weekend, and an HR person. Home shows a reminder to owners,
  admins and HR until the steps are done.
- **People** `/app/people`: Directory (status, joining countdown, link actions), Org chart (the
  reporting tree), and a link to Settings → People & roles (roles and plain invites; owner and admin, D39). **Add employee** creates the
  record and the joining link, with a preview of what the new person will see.
- **Joining link** `/invite/:token`: greets them by name with role, manager, teams and start
  date. Sign-in with the work account; any other account is refused.
- **Welcome** `/app/welcome`: three skippable steps — your job (read-only, "Tell HR" if
  wrong), about you (`EmployeePersonal`), working hours.
- **First week** card on Home: teams, emergency contact, working hours, an intro with the
  manager (Pimon offers it, with an approval card), a hello in the team channel. Every item is
  computed from real data.
- **Notifications**: the bell (`Notification` + socket `notification:new`). On joining, the
  person who sent the link, the manager and the team leads are told.
- **Pimon** reads the company (`find_employees`, `get_reporting_line`, `get_company_structure`)
  and does the work through approval cards (D35): add or update employees, new joining links,
  departments, offices, company settings, teams.

Tests: API jest `tests/app/employees.test.ts`, e2e `e2e/hr.mjs` (48 checks: setup, joining link,
single use, resend/cancel, personal-detail privacy, loops, and another company seeing none of it).

## 10. Built: company join links (2026-12-22, D37)

For a company that already has many people: HR makes **one link**, posts it in the company group,
and everyone opens it, signs in with their work account and fills in their own job details.

- **Data.** `Invitation` (with `email` null) gets `label`, `maxUses`, `useCount` and
  `collectProfile`. `EmployeeProfile` gets `needsReview` and `joinedViaInvitationId`, a composite
  foreign key to the link. Migration `company_join_links`. A CHECK keeps `useCount` between 0 and
  `maxUses`.
- **Joining.** The company email domain is still required, so a forwarded link is useless outside
  the company. A seat is claimed with a conditional update, so two people can't both take the last
  place, and the CHECK refuses going over the cap regardless. The joiner's record is marked
  `needsReview`.
- **The joiner.** `/app/welcome` step 1 becomes an editable form: employee ID, designation,
  department, manager, office, type, joining date and teams (up to 5; picking a team joins it).
  `PUT /employees/me/job` works only while `needsReview` is set and the person came through a join
  link.
- **HR.** People has a **Join link** button: an optional name, how long it works (1–3 days — never
  longer, so a link in a group stops working soon after the batch joins) and an optional cap.
  Everyone joins as a member; HR raises roles later in Settings → People & roles. HR copies the link plus a ready-made group message, and can see and stop open links
  (with joined and to-review counts). The directory adds a **Needs review** filter and badge, and a
  **Review** dialog to correct the details and then Save and confirm (`POST /employees/:id/review`).
  After that, only HR changes job details. The same dialog is the general **Edit** for any
  employee.
- **Notifications.** Whoever made the link hears "<person> joined via “<link>” — review their
  details".
- **Pimon.**
  - `create_join_link` is an approval card, and the link is shown once after Confirm. Pimon is told
    to use it, not one-by-one adds, for a whole team.
  - `find_employees(needs_review=true)` answers "who still needs review?" from the API. Measured:
    without it, Pimon guessed the answer from team lists.

Tests: jest (join links, capped seat, own job only before review, review), and `e2e/hr.mjs`
section G (18 checks, including someone outside the company domain, a full link and a stopped
link).

## 11. Later

- **Row-level security** as a fourth isolation layer: a `skedula_app` database role, with
  `SET LOCAL app.organization_id` in each transaction through a Prisma extension.
- **Encrypted government IDs and bank details** (PAN, Aadhaar, account numbers) in a separate
  table, stored only through `encryptSecret`.
- **Documents** (offer letters, payslips) in `StorageService`.
- **Composite keys on the older tables.** `TeamMembership`, `ConversationMember`,
  `CalendarEntryAttendee` and others predate this design and rely on layer 3 (scoped queries).
