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
| POST | `/invitations` | OWNER, ADMIN | ✅: `{email?, role}`. No email = a link anyone **on the company domain** can use for 7 days. An email outside the domain → 400 `DOMAIN_MISMATCH`. Only the owner can invite admins. The URL is returned once |
| GET | `/invitations` | OWNER, ADMIN | ✅: pending |
| DELETE | `/invitations/{id}` | OWNER, ADMIN | ✅: revoke |
| GET | `/invitations/preview/{token}` | public | ✅: workspace name, inviter, role |
| POST | `/invitations/accept` | signed in | ✅: `{token}` (link) or `{invitationId}` (an email invite addressed to you) |
| GET / PATCH | `/me/preferences` | any | 🔜 P2: working hours, timezone |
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
| POST | `/approvals` | any (Pimon proposes) | ✅: `{action: calendar_entry.create, conversationId, payload}` → validated like the action's own route, stored PENDING for 15 min with a code-written `summary`/`details` → 201 `{approval}`. Changes nothing |
| GET | `/approvals?conversationId=` | your own | ✅: your approvals in one Pimon conversation (cards after reload). Unanswered and past due reads as `EXPIRED` |
| POST | `/approvals/{id}/approve` | **you, in the app** (internal key → 403) | ✅: hash + expiry + re-validation, runs once → `{approval}` with `APPROVED` + `resultText`. 409 already decided / no longer valid, 410 expired, 404 not yours |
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
