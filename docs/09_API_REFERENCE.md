# 09 · API reference

All web-facing routes live under `/api/app`. Every route except sign-in accepts either:
- the browser session (cookie + CSRF header on writes), or
- ai-service's internal key with `X-User-Id` + `X-Organization-Id`.

The same permission checks run either way.

Interactive docs: `http://localhost:4050/api-docs` (basic auth from `api/.env`). The swagger JSDoc
on each route is the detailed contract. This page is the map.

**Legend:**
- ✅ built;
- 🔜 planned, with its phase from [11_ROADMAP.md](11_ROADMAP.md);
- 🗑 to remove.

## Auth and session

| Method | Path | Who | Status |
|---|---|---|---|
| GET | `/auth/config` | public | ✅: which sign-in methods are on |
| GET | `/auth/google` | public | ✅: redirects to Google consent (PKCE + signed state). `?invite=<token>` accepts that invite after sign-in |
| GET | `/auth/google/callback` | public | ✅: redirects to `/app`, `/onboarding` or `/sign-in?error=…` |
| GET | `/auth/microsoft`, `/auth/microsoft/callback` | public | ✅ |
| POST | `/auth/register`, `/auth/login` | public | ✅ **development only**. Answers 404 unless `ALLOW_PASSWORD_LOGIN=true` |
| POST | `/auth/refresh` | cookie | ✅ |
| POST | `/auth/logout` | cookie | ✅ |
| GET | `/auth/me` | any (also mid-onboarding) | ✅: user, active workspace (null while onboarding), role, workspaces, connected accounts, pending invites |
| POST | `/auth/switch-organization` | signed in | ✅ |

## Workspace, invitations, settings

| Method | Path | Who | Status |
|---|---|---|---|
| POST | `/organizations` | signed in (onboarding) | ✅: create workspace. The caller becomes OWNER and the session switches to it. Locked to the caller's company email domain; a personal address → 400 `PERSONAL_EMAIL` |
| GET | `/organization` | any | ✅: active workspace settings |
| PATCH | `/organization` | OWNER, ADMIN | ✅: name, timezone, auto-join (domain = the admin's own company domain, never free mail) |
| POST | `/organization/transfer-ownership` | OWNER | ✅: `{userId}` an active member becomes OWNER, you become ADMIN (one transaction) |
| POST | `/organization/close` | OWNER | ✅: `{confirmName}` must match the name. Deactivates the workspace (data kept), revokes open invites, moves your session → `{organizationId}` of another workspace or null |
| GET | `/auth/sessions` | signed in (browser only) | ✅: your devices `{id, deviceLabel, createdAt, lastSeenAt, current}` |
| DELETE | `/auth/sessions/{id}` | signed in (browser only) | ✅: sign out another device of yours (this one → 400; not yours → 404) |
| POST | `/auth/sessions/sign-out-others` | signed in (browser only) | ✅: `{signedOut}` |
| GET / PUT | `/notifications/preferences` | any | ✅: per kind `{kind, label, hint, bell, popup, bellLocked, popupOnly}`; PUT `{kind, bell?, popup?}`. A kind that asks you to act can't leave the bell (400) |
| POST | `/invitations` | OWNER, ADMIN | ✅: `{email?, role}`. No email = a link anyone **on the company domain** can use for 7 days. An email outside the domain → 400 `DOMAIN_MISMATCH`. Only the owner can invite admins. The URL is returned once |
| GET | `/invitations` | OWNER, ADMIN | ✅: pending |
| DELETE | `/invitations/{id}` | OWNER, ADMIN | ✅: revoke |
| GET | `/invitations/preview/{token}` | public | ✅: workspace name, inviter, role |
| POST | `/invitations/accept` | signed in | ✅: `{token}` (link) or `{invitationId}` (an email invite addressed to you) |
| PATCH | `/profile` | any | ✅: your name and timezone. Working hours: `PUT /calendar/working-hours` |
| GET | `/me/connected-accounts` | any | ✅ (as `connectedAccounts` in `/auth/me`) |
| DELETE | `/me/connected-accounts/{id}` | any | 🔜 P2: disconnect and revoke at the provider |

## People and teams

| Method | Path | Who | Status |
|---|---|---|---|
| GET | `/members?q=` | any | ✅: with workspace role and `calendarConnected` |
| PATCH | `/members/{userId}` | OWNER, ADMIN | ✅: `{role?, isActive?}`. An admin manages managers and members only. No self-changes. At least one owner always remains. Removing someone also removes them from every team |
| GET | `/people/resolve?names=a,b` | any | ✅: for Pimon. Per name `{query, match: exact\|partial\|none, people[{userId, name, email, timeZone, calendarConnected, isYou}]}` |
| GET | `/teams[?mine=true]` | any | ✅: each team with member count, leads and `myRole` |
| POST | `/teams` | **any member** (becomes LEAD) | ✅: `{name, description?, memberIds?}` |
| GET | `/teams/{id}` | any | ✅: members + `canManage` |
| PATCH | `/teams/{id}` | team LEAD or workspace manager | ✅: rename or describe |
| DELETE | `/teams/{id}` | team LEAD or workspace manager | ✅ |
| POST | `/teams/{id}/members` | team LEAD or workspace manager | ✅: `{userIds[], role?}`. Workspace members only |
| PATCH | `/teams/{id}/members/{userId}` | team LEAD or workspace manager | ✅: make lead or member. At least one lead remains |
| DELETE | `/teams/{id}/members/{userId}` | team LEAD or workspace manager, **or yourself (leave)** | ✅ |

## Company: employees, structure, notifications (docs/15, D33/D34)

"People admin" = OWNER, ADMIN or HR. Every id from another company reads as 404; a department,
manager, office or team from another company is refused (400) — and the database's composite
foreign keys refuse it even if a check were missed.

| Method | Path | Who | Status |
|---|---|---|---|
| GET | `/employees?q=&status=` | any | ✅: the directory — job facts only, never personal details. `q` matches every word (a full name works). Exited people hidden unless `status=EXITED`. People admins also get each invited person's `invite {state: pending\|expired\|cancelled}`. Returns `{employees, canManage}` |
| GET | `/employees/next-code` | people admin | ✅: next ID in the company's pattern (`EMP-0141` → `EMP-0142`) |
| POST | `/employees` | people admin | ✅: add an employee + joining link in one transaction: record `INVITED`, single-use link to the work email (14 days), `InvitationTeam` rows. Work email must be on the company domain; email and employee ID unique (case-insensitive); only the owner adds admins. Returns `{employee, invitation, url}` — the URL only here |
| GET | `/employees/{id}` | any | ✅: job facts; `personal` too for yourself or a people admin |
| PATCH | `/employees/{id}` | people admin | ✅: job facts. No reporting loops (400 `MANAGER_LOOP`) |
| POST / DELETE | `/employees/{id}/joining-link` | people admin | ✅: new link (old one dies, same teams and role) / cancel (record stays) |
| GET / POST | `/employees/join-links` | people admin | ✅: company join links (D37). POST `{label?, expiresInDays 1–3 (default 3), maxUses?}` — everyone joins as MEMBER → `{link, url}` (URL once); GET lists open links with `useCount`, `joined`, `waitingForReview` |
| DELETE | `/employees/join-links/{id}` | people admin | ✅: stop a link (joiners stay) |
| PUT | `/employees/me/job` | the joiner | ✅: own job details + teams — only while `needsReview` after a join link (else 403 `HR_OWNS_JOB`) |
| POST | `/employees/{id}/review` | people admin | ✅: confirm self-entered details (409 if already reviewed) |
| GET | `/employees/me` | any | ✅: your record, personal details and the first-week checklist (computed from real data) |
| PUT | `/employees/me/personal` | any | ✅: your own phone, birthday, emergency contact… (validated) |
| POST | `/employees/me/report` | any | ✅: "Something wrong? Tell HR" → a notification to whoever sent your link (or HR) |
| GET | `/company/setup` | any | ✅: settings, departments, offices, `hasHrPerson`, four step flags |
| PATCH | `/company/settings` | people admin | ✅: `{timezone?, leaveYearStartMonth? 1–12, weekendDays?}` |
| GET / POST | `/company/departments` | any / people admin | ✅: flat list with `parentId`, head, headcount. Names unique per company (case-insensitive) |
| PATCH / DELETE | `/company/departments/{id}` | people admin | ✅: no loops (400 `DEPARTMENT_LOOP`); delete only when empty (409) |
| GET / POST / PATCH / DELETE | `/company/locations[/{id}]` | any / people admin | ✅: offices; delete only when unused (409) |
| GET | `/notifications` | any | ✅: your latest 30 + `unreadCount` |
| POST | `/notifications/read` | any | ✅: `{ids?}` — yours only; omit ids for all |

Joining: `GET /invitations/preview/{token}` now includes `employee {firstName, designation,
department, manager, joiningDate, teams[]}` for a joining link. Accepting links the account to
that record, activates it and adds the teams in the same transaction; every other way in (plain
invite, auto-join, creating a workspace) creates the person's record. New joiners are sent to
`/app/welcome`.

| PUT | `/employees/me/joining-date` | the person, once (D41) | ✅: `{joiningDate}` — the real first day when the record was made automatically; a member's answer waits for HR's review; 403 `HR_OWNS_JOB` once confirmed |

`GET /auth/me` also returns `workAnniversary: {years, since} | null` (today, in the workspace's timezone).

## Tasks (docs/16, D36)

| Method | Path | Who | Status |
|---|---|---|---|
| GET | `/tasks?view=mine\|given\|team&status=open\|done\|all&teamId=` | any | ✅: soonest due first |
| GET | `/tasks/assignable` | any | ✅: who you may give a task to |
| POST | `/tasks` | any (rules in docs/16) | ✅: `{title, assigneeUserId, teamId?, dueOn?, priority?, description?}`. The assignee is notified. 403 `CANNOT_ASSIGN`, 400 `NOT_A_MEMBER` / `NOT_IN_TEAM` |
| GET | `/tasks/{id}` | involved people | ✅: `{task (+canEdit, canUpdateStatus), comments}`; 404 otherwise |
| PATCH | `/tasks/{id}` | giver or a manager | ✅: title, notes, due, priority, person, team |
| POST | `/tasks/{id}/status` | assignee, giver, a manager (cancel: giver or a manager) | ✅: `{status, note?}`. DONE notifies the giver, team leads and the manager |
| POST | `/tasks/{id}/comments` | involved people | ✅: notifies the other side |

## Leave (docs/18, D40)

| Method | Path | Who | Status |
|---|---|---|---|
| GET | `/leave/types?all=` | any (`all=true`: people admins) | ✅: the company's leave types and rules |
| POST · PUT · PATCH | `/leave/types`, `/leave/types/{id}`, `/leave/types/{id}` `{archived}` | people admins | ✅: 409 `CODE_TAKEN` |
| GET | `/leave/balances?employeeId=` | self, their manager, people admins | ✅: this leave year's balances (404 for anyone else) |
| GET | `/leave/ledger?leaveTypeId&employeeId=` | same | ✅: the lines behind a balance |
| POST | `/leave/quote` | any | ✅: `{days, sandwichDays, offDays, balanceAfter, approver, problems}`, nothing saved |
| GET · POST | `/leave/requests?view=mine\|approvals\|team\|all` | any (`all`: people admins) | ✅: list with `approvalsWaiting` · apply (400 with the rule broken, 409 overlap) |
| POST | `/leave/requests/{id}/decision` · `/leave/requests/{id}/cancel` | approver or people admins · the person (before it starts) or people admins | ✅ |
| POST | `/leave/adjustments` | people admins | ✅: `{employeeId, leaveTypeId, days, note}` |
| GET · POST · DELETE | `/company/holidays?year`, `/company/holidays/{id}` | any · people admins | ✅ |

## Team chat

Details, rules and realtime events: [14_TEAM_CHAT.md](14_TEAM_CHAT.md). Every route: a member of
that conversation (team channel = team member), else 404.

| Method | Path | Who | Status |
|---|---|---|---|
| GET | `/chat/conversations` | any | ✅: your channels, DMs and groups, with unread counts, and who's online |
| POST | `/chat/conversations/direct` | any | ✅: `{userId}` → the one conversation with that colleague (201 created / 200 existing) |
| POST | `/chat/conversations/group` | any | ✅: `{title?, userIds}` (up to 49 others) |
| GET | `/chat/conversations/{id}` | member | ✅: summary + members with read marks |
| PATCH | `/chat/conversations/{id}` | group member | ✅: rename a group |
| POST | `/chat/conversations/{id}/members` | group member | ✅: add people to a group |
| POST | `/chat/conversations/{id}/leave` | group member | ✅ |
| GET | `/chat/conversations/{id}/messages?before&limit` | member | ✅: oldest first, pages of ≤100 |
| POST | `/chat/conversations/{id}/messages` | member | ✅: `{body?, attachmentIds?, replyToId?, clientId?}` |
| POST | `/chat/conversations/{id}/read` | member | ✅: mark read up to now |
| GET | `/chat/conversations/{id}/files` | member | ✅: shared files, newest first |
| POST | `/chat/conversations/{id}/attachments` | member | ✅: multipart `file`, ≤25 MB, type detected from content (415 otherwise) |
| GET | `/chat/attachments/{id}` | member (unsent: uploader) | ✅: the file (`?download=1`) |
| PATCH | `/chat/messages/{id}` | author | ✅: edit |
| DELETE | `/chat/messages/{id}` | author, workspace OWNER/ADMIN | ✅: soft delete (text, files, reactions removed) |
| POST | `/chat/messages/{id}/reactions` | member | ✅: `{emoji}` toggles yours |

Realtime: Socket.IO on the API's own port (`/socket.io/`), cookie-authenticated, push-only.

## Calendar and scheduling

| Method | Path | Who | Status |
|---|---|---|---|
| GET | `/calendar/me` | any | ✅: your connection `{status: connected\|not_connected\|reconnect, provider, email}`, working hours and timezone |
| GET | `/calendar/events?from=&to=` | any (**yourself only**) | ✅: your own events for the Calendar view (≤42 days, your timezone) → `{status, provider, timeZone, range, events[{id, title, allDay, start, end, location, joinUrl, webUrl, tentative}]}`. Timed = UTC ISO; all-day = YYYY-MM-DD, end exclusive. Declined/cancelled left out; links https only. Takes no user id |
| POST | `/calendar/entries` | any | ✅: add to Skedula's calendar `{kind: MEETING\|BUSY, title, notes?, location?, allDay, date, endDate? (all-day, ≤31 days), start?, end? (timed, "HH:MM" in your timezone), attendeeIds? (MEETING only, members)}` → 201 `{event}`. Pushes `calendar:changed` to the people invited |
| PUT | `/calendar/entries/{id}` | the person who added it | ✅: same body, replaces it (attendees too). A guest → 403; not yours to see → 404 |
| DELETE | `/calendar/entries/{id}` | the person who added it | ✅: 204. Tells the people invited |
| PUT | `/calendar/working-hours` | any (yourself) | ✅: `{days[0-6], start "HH:MM", end "HH:MM", timeZone?}`. Day at least 60 minutes. IANA timezone |
| POST | `/calendar/availability` | any (only colleagues in the workspace) | ✅: `{userIds ≤20, from, to}` (YYYY-MM-DD, ≤14 days) → per person `status`, working hours, timezone and busy intervals (`null` when unknown). A non-member id → 400 |
| POST | `/calendar/slots` | any | ✅: `{attendeeIds, optionalIds?, durationMin 15–480, from, to}`. You are always a required attendee → `{timeZone, range, slots[{start, end, reason, backToBack}], unknown[{userId, name, status}], closest}` (top 3, ≥60 min apart) |

Colleagues get busy times only, never event titles; titles come back only from `/calendar/events`, for yourself. `/calendar/events` also returns Skedula entries you added or were invited to (`source: SKEDULA`, with `skedula: {id, kind, notes, canEdit, organizer, attendees}`), even with no calendar connected. Availability and slots count Skedula entries as busy; `calendarKnown: false` keeps an unconnected calendar reported as unknown. Rate limited per user (`CALENDAR_RATE_LIMIT_MAX`, default 120
per 10 minutes). Unknown calendars never block a slot; they are listed in `unknown`.

## Meetings

| Method | Path | Who | Status |
|---|---|---|---|
| GET | `/meetings?from&to` | any (own meetings) | 🔜 P3 |
| POST | `/meetings` | any member | 🔜 P3: creates the calendar event + invites. Requires an `Idempotency-Key`. From Pimon, only via an approval |
| GET | `/meetings/{id}` | attendee | 🔜 P3 |
| PATCH | `/meetings/{id}` | organiser | 🔜 P3: reschedule or edit |
| DELETE | `/meetings/{id}` | organiser | 🔜 P3: cancel and notify |
| POST | `/meetings/{id}/room-token` | attendee | 🔜 P5: LiveKit token |
| GET | `/meetings/{id}/messages` | attendee | 🔜 P5: shared chat + own private thread |

## Guests

| Method | Path | Who | Status |
|---|---|---|---|
| GET | `/guest/{token}` | guest link | 🔜 P5: meeting title and time, then join |
| POST | `/guest/{token}/join` | guest link | 🔜 P5: display name → guest session + room token |

## Documents

| Method | Path | Who | Status |
|---|---|---|---|
| POST | `/meetings/{id}/documents` | attendee (member) | 🔜 P4: multipart upload, with visibility |
| GET | `/meetings/{id}/documents` | attendee | 🔜 P4: filtered by visibility |
| PATCH | `/meetings/{id}/documents/{docId}` | uploader, organiser | 🔜 P4: change visibility |
| DELETE | `/meetings/{id}/documents/{docId}` | uploader, organiser, admin | 🔜 P4 |
| GET | `/meetings/{id}/documents/{docId}/file` | attendee allowed by visibility | 🔜 P4 |
| POST | `/meetings/{id}/documents/search` | attendee (used by Pimon) | 🔜 P5: `{query, context: 'shared' \| 'private'}` → passages |

## Approvals

| Method | Path | Who | Status |
|---|---|---|---|
| GET | `/approvals/{id}` | requester | 🔜 P3 |
| POST | `/approvals/{id}/approve` | requester only (browser session, never the internal key) | 🔜 P3 |
| POST | `/approvals/{id}/reject` | requester | 🔜 P3 |

Approve and reject **refuse the internal key**. Only a person can approve, never Pimon itself.

## Approvals (Pimon's changes)

| Method | Path | Who | Status |
|---|---|---|---|
| POST | `/approvals` | any (Pimon proposes) | ✅: `{action, conversationId, payload}` — `action` is one of `calendar_entry.create`, `employee.create`, `employee.update`, `employee.resend_link`, `department.create`, `location.create`, `company.settings`, `team.create`, `team.add_members`, `task.create`, `task.status`, `join_link.create`. Each is checked with the same schema as its manual route **and the requester's own role** (a member can't get Pimon to add an employee) → validated like the action's own route, stored PENDING for 15 min with a code-written `summary`/`details` → 201 `{approval}`. Changes nothing |
| GET | `/approvals?conversationId=` | your own | ✅: your approvals in one Pimon conversation (cards after reload). Unanswered and past due reads as `EXPIRED` |
| POST | `/approvals/{id}/approve` | **you, in the app** (internal key → 403) | ✅: hash + expiry + re-validation, runs once → `{approval, reveal?}` with `APPROVED` + `resultText`. `reveal {label, url}` carries a one-time secret (a joining link) **only in this response** — it is never stored on the approval, so Pimon can't read it. A rule that fails on confirm (e.g. the email got taken meanwhile) → 409 `FAILED` with that rule's words. 409 already decided / no longer valid, 410 expired, 404 not yours |
| POST | `/approvals/{id}/reject` | you, in the app | ✅: `REJECTED`, nothing happens |

## Pimon chat

| Method | Path | Status |
|---|---|---|
| POST | `/ai/conversations` | ✅ |
| GET | `/ai/conversations` | ✅ |
| GET | `/ai/conversations/{id}/messages` | ✅ |
| PATCH | `/ai/conversations/{id}` | ✅: rename (`{title}`, 1–100 chars). Someone else's conversation → 404 |
| DELETE | `/ai/conversations/{id}` | ✅: delete it and all its messages (204). Someone else's → 404 |
| POST | `/ai/chat` | ✅ |
| POST | `/ai/chat/stream` | ✅ (SSE) |

## Realtime

Socket.IO namespace `/meetings`. Events are listed in [07](07_MEETING_ROOM_AND_CHAT.md#realtime-events).

## ai-service internal routes

These are called only by the api, with the internal key and acting identity.

| Method | Path | Status |
|---|---|---|
| GET | `/health`, `/health/ready`, `/internal/ping` | ✅ |
| POST / GET | `/internal/conversations` | ✅ |
| GET | `/internal/conversations/{id}/messages` | ✅ |
| POST | `/internal/conversations/{id}/generate[/stream]` | ✅ |
| POST | `/internal/documents/{id}/index` | 🔜 P4 |
| POST | `/internal/meetings/{id}/ask` | 🔜 P5: meeting question with allowed document ids, streamed |

## Errors

The body is always `{ message, code?, errors? }`.

| Status | Means |
|---|---|
| 400 | Validation (`errors` lists the fields) |
| 401 | Not signed in |
| 403 | Signed in but not allowed (role), or access to the workspace was revoked |
| 404 | Doesn't exist, **or belongs to another workspace** |
| 409 | Conflict (duplicate, or an idempotency key reused with a different body) |
| 429 | Rate limited |
| 502 | ai-service or provider unreachable |
