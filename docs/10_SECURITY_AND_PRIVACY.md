# 10 · Security and privacy

## Principles

1. **Workspace isolation.** Every query on workspace data filters by the active workspace. Anything
   from another workspace reads as **404**.
2. **Pimon has your permissions, never more.** The internal key only proves the caller is
   ai-service. The membership check runs on every request exactly as for a browser
   (`api/src/middleware/auth.ts`).
3. **Nothing is sent without a person saying yes.** Creating, changing or cancelling meetings and
   attaching documents go through an approval bound to the exact operation.
4. **Least data.** Calendar scopes only. Busy/free and our own events are read, not everyone's event
   details. No mail access.

## Authentication

| Area | How |
|---|---|
| Sign-in | Google / Microsoft OAuth 2.0 authorization-code flow with **PKCE** and a signed `state` (CSRF for the redirect) |
| Session | httpOnly access JWT (15 min) + rotating refresh token. Only the refresh token's sha256 is stored |
| CSRF | Double-submit cookie (`XSRF-TOKEN` ↔ `X-XSRF-TOKEN`) on every browser write |
| Deactivation | Takes effect on the next request (membership is re-read every time) |

## Provider tokens

- Encrypted at rest with AES-256-GCM (`TOKEN_ENCRYPTION_KEY`, 32 random bytes). Kept in api only.
  They never reach the browser, ai-service or the logs.
- Used only for the user who granted them. To read a colleague's availability, we use **that
  colleague's** token, and only to get busy/free.
- Disconnecting an account revokes the token at the provider and deletes it from our DB.

## Roles and permissions (D38)

A regular **member** does their own work: chat, meetings, their tasks, their calendar, their leave
and Pimon. HR's and managers' work is neither shown to them nor allowed for them. The API refuses
it (403), the app hides it, and Pimon isn't even offered those tools.

| Action | Owner | Admin | HR | Manager | Member | Guest |
|---|---|---|---|---|---|---|
| Roles, remove people, auto-join (Settings → People & roles, Join rules) | ✅ | ✅ (not owners or admins) | ❌ | ❌ | ❌ | ❌ |
| Transfer ownership, close the workspace (Settings → Danger zone) | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Company name, timezone, leave year, weekend, departments, offices (Settings → Company) | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ |
| Leave types and rules, holidays, balance adjustments, everyone's leave (Settings → Leave policy) | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ |
| Apply for leave, see own balances | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Approve or decline leave | anyone's | anyone's | anyone's | their direct reports' | their direct reports' | ❌ |
| Own profile, working hours, notifications, devices (Settings → You) | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Add employees, joining and join links, review and edit job details, company setup | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ |
| See the directory and org chart (job facts only) | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| See someone's personal details | ✅ | ✅ | ✅ | ❌ | own only | ❌ |
| Create a team (creator becomes its lead) | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| Edit a team, add/remove people, delete it | ✅ | ✅ | ✅ | ✅ | only teams they lead | ❌ |
| Leave a team | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Give someone a task | anyone | anyone | anyone | anyone | themself; their direct reports; their led team's members | ❌ |
| Chat: direct messages and group chats | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Schedule meetings (with Pimon or by hand) | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Reschedule or cancel a meeting | organiser | organiser | organiser | organiser | organiser | ❌ |
| See colleagues' busy/free | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Attach documents | attendee | attendee | attendee | attendee | attendee | ❌ |
| See team-only documents | attendee | attendee | attendee | attendee | attendee | ❌ |
| See All attendees documents | attendee | attendee | attendee | attendee | attendee | ✅ |
| Shared chat / private Pimon panel | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ (guest-level documents only) |

Where these live:
- People rules: `PEOPLE_ADMIN_ROLES` (`services/EmployeeService.ts`).
- Team creators: `TEAM_CREATOR_ROLES` (`services/TeamService.ts`).
- Task rules: `services/TaskService.ts`.
- In the web app: `PEOPLE_ADMIN_ROLES` and `MANAGER_ROLES` (`web/src/types/auth.ts`).
- In Pimon: `Tool.roles`, filtered by `select_tools(…, role=…)`.

## Guests

- The join link has a random token. Only its hash is stored. It works for **one meeting**, from 15
  minutes before the start until the meeting ends.
- A guest session can reach only: that meeting's room, its shared chat, their own private panel,
  and All attendees documents.
- Guests can't see the attendee list's emails, other meetings, or the workspace.

## Pimon-specific risks

| Risk | Mitigation |
|---|---|
| Prompt injection inside a document or a chat message | Retrieved text is quoted data. Tools only reach what the asker may see. CHANGE actions always need a human click |
| Leaking a team-only document to a guest | Visibility is enforced in the search query, not by asking the model |
| Fabricated availability or bookings | Availability comes only from provider calls. "Booked" only after the provider confirms |
| Runaway cost | Per-user and per-meeting rate limits, at most 3 parallel meeting questions, token limits |
| Duplicate bookings on retry | An idempotency key on every write from Pimon, plus a unique `Meeting.idempotencyKey` |

## Privacy and retention

| Data | Kept | Deletable by |
|---|---|---|
| Meeting documents | While the meeting exists. Optional auto-delete (suggested 30 days for resumes) | Uploader, organiser, admin |
| Meeting chat | While the meeting exists | Organiser, admin |
| Pimon conversations | Until the user deletes them | User |
| Provider tokens | Until disconnect or account deletion | User |
| Audit events | 1 year | Not user-deletable |

- **Account deletion:** removes the user's tokens, private Pimon threads and memberships.
  Meetings they organised stay for the other attendees.
- **Version 2 transcription:** shown on screen whenever it's on, can be turned off by the
  organiser, with retention defined before launch.
- **Logs:** request ids, status and timing only. No document text, chat content or tokens
  (ai-service's debug logging stays off outside development).
