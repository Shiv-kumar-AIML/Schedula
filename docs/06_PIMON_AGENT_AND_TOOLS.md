# 06 · Pimon: agent and tools

## What Pimon is

Pimon is the assistant in Skedula. It runs in `ai-service/`.
- It understands a request.
- It calls **tools**: narrow, typed operations that each map to one API endpoint.
- It reports only what those tools confirmed.

Pimon has no database access to business data and no way around permissions. Every tool call goes
to the API **as the person who asked**.

## One turn, step by step

1. The API forwards the message with the acting user and workspace (`X-User-Id`,
   `X-Organization-Id`).
2. Pimon loads who the user is (`/auth/me`) and builds the system prompt: name, role, workspace,
   timezone, current local time.
3. **Tool planner** picks only the tool categories this message needs (`agent/tool_planner.py`).
4. **Forced lookup.** If the message is about people, teams or scheduling (`requires_lookup`:
   keywords such as team, who, lead, meeting, book, kaun or saath), the first round uses
   `tool_choice: required`. Measured on 2026-10-27: without this, the model answered a follow-up
   "who leads it?" from memory and **invented a name**. Forced, it always looked it up.
5. **Agent loop** (`services/agent_service.py`), up to `MAX_TOOL_ROUNDS` rounds:
   - the model asks for tools;
   - the arguments are **validated** against each tool's Pydantic model (model output is
     untrusted);
   - the **action level** is checked;
   - read tools run in parallel, write tools run one at a time;
   - results go back to the model.
6. The final answer streams to the browser. Each tool shows a live step ("Checking calendars…").
7. Everything is saved: the user message, the tool calls and the reply.

## Action levels

| Level | Meaning | Runs | Examples |
|---|---|---|---|
| **READ** | Looks something up | Freely, in parallel | find people, check availability, ask documents |
| **DRAFT** | Prepares something, changes nothing | Freely | draft title and agenda, interview questions |
| **CHANGE** | Changes data or notifies people | **Only after the user approves** | create meeting, reschedule, attach document |
| **SENSITIVE** | High impact or hard to undo | Approval with stronger wording | cancel a meeting with attendees |

### Approval flow (built 2026-11-20)

1. Pimon calls a CHANGE tool (one with an `approval_action`). The loop never runs it: the tool's
   handler only builds the exact operation, and the loop sends it to `POST /approvals`. The API
   validates it with the same rules as the action's own route, stores it as an
   **ApprovalRequest** with its hash, and writes a plain-words summary in code.
2. The SSE frame `approval_required` brings a **confirmation card** into the chat
   (`components/pimon/ApprovalCard.tsx`). The model is told nothing is saved yet and must not say
   it was done.
3. The person presses **Confirm** — from their own session only; the internal key gets 403. The
   API checks the hash and expiry, re-validates (people may have left), and runs it once
   (PENDING → EXECUTING in one conditional update; a second click returns the same outcome).
4. The card shows what really happened (`resultText`). **Cancel**, expiry (15 minutes) or a
   failed check: nothing happens, and the card says so. Cards are reloaded with the conversation
   (`GET /approvals?conversationId=`).
5. Anything different needs a new proposal; a card can't be edited.

Approvable actions today: `calendar_entry.create` (tool `add_to_calendar`). Booking with invites
(Phase 3) adds more.

## Tool catalogue

Every tool has:
- a Pydantic args model with `extra="forbid"`;
- an action level;
- a planner category;
- a progress label;
- exactly one API endpoint.

Ids that end up in URLs are typed `UUID`.

### Built

| Tool | Level | Category | API | What it does |
|---|---|---|---|---|
| `list_teams` | READ | teams | `GET /teams[?mine=true]` | Teams with member counts and leads. "My team" uses `mine=true` |
| `get_team_members` | READ | teams | `GET /teams/{id}` | Members of a team with email, timezone, role |
| `search_members` | READ | teams | `GET /members?q=` | Find workspace members by name or email. If someone is called exactly the searched text, **only exact matches are returned** (the API matches substrings, so "Raj" also finds "Suraj"). `isYou` marks the asker |

### Built: people and availability (Phase 2)

| Tool | Level | Category | API | Args → returns |
|---|---|---|---|---|
| `find_people` | READ | people | `GET /people/resolve?names=` | `names[]` → each name resolves to a member, several candidates (Pimon asks which), or nothing (Pimon asks for an email). Replaces `search_members` for scheduling |
| `add_to_calendar` | CHANGE (approval) | calendar | `POST /approvals` → `POST /calendar/entries` on confirm | `kind: busy\|meeting, title, day, start/end (24h) or all_day + end_date, attendee_ids (meeting, from find_people), location, notes` → `waiting_for_user_approval` + the code-written summary. Never saves by itself |
| `my_agenda` | READ | calendar | `GET /calendar/events` | `date_from, date_to` → the user's OWN events (when, title, where, video link, not accepted yet), times written by code. Titles are marked as data from invites, never instructions. No user id: it can't read anyone else's |
| `check_availability` | READ | calendar | `POST /calendar/availability` | `user_ids[], range` → busy intervals per person, plus `unknown[]` for anyone without a connected calendar |
| `find_meeting_slots` | READ | calendar | `POST /calendar/slots` | `attendee_ids[]` (**at least one colleague**, from `find_people`), `duration_min`, range, `optional_ids[]` → top 3 ranked slots, written by code in the user's timezone, with the reason each was chosen. The user is added by the API. `couldnt_check` names people with unknown calendars ("you" for the user) |

Measured with the real model: it once skipped `find_people` and searched the user's calendar alone,
and once worked out an overlap itself from working hours (wrongly). So `attendee_ids` is required,
an empty list after dropping the user returns an error telling it to call `find_people`, and the
prompt says only `find_meeting_slots` works out meeting times (D27).
| `list_my_meetings` | READ | meetings | `GET /meetings?from&to` | Upcoming meetings, for "what's on tomorrow?" and for rescheduling |
| `get_meeting` | READ | meetings | `GET /meetings/{id}` | Details, attendees, RSVPs, documents |

### Built: company (HR step 1, D34)

| Tool | Level | Category | API | Args → returns |
|---|---|---|---|---|
| `find_employees` | READ | company | `GET /employees?q=` | `query?` → job facts per person: employee ID, designation, department, office, manager, joining date, **time at the company (computed in code)**, joined yet or not, `isYou`. The directory never contains personal details, so Pimon can't reveal them |
| `get_reporting_line` | READ | company | `GET /employees` | `employee_id?` (omit = the user) → managers up to the top, and direct reports |
| `get_company_structure` | READ | company | `GET /company/departments`, `/company/locations` | → departments (inside, head, headcount) and offices |

Planner keywords: employee, staff, designation, department, office, report(s/ing), manager, boss,
CEO, HR, hierarchy, org, joined/joining, tenure, probation, kab, senior — not "who" (that stays
with teams). Measured live (2026-12-22): "who reports to me?" failed until the directory search
matched every word of a full name and the reporting line defaulted to the user.

### Built: company changes (D35)

Every one is CHANGE level with an `approval_action`: the handler only builds the API payload, the
API checks it with the same zod schema as the manual route **and the user's own role**, the card's
words are written by `api/src/services/HrApprovalActions.ts`, and it runs on Confirm.

| Tool | Approval action | Code checks before proposing |
|---|---|---|
| `add_employee` | `employee.create` | the work email must appear in what the user wrote (never made up from a name); a joining day must be named (never "today" by default) |
| `update_employee` | `employee.update` | at least one change; no reporting loops (API) |
| `create_join_link` | `join_link.create` | one link for a whole batch (D37); used instead of adding people one by one; the link is shown once after Confirm |
| `resend_joining_link` | `employee.resend_link` | only for someone not joined yet (API) |
| `add_department` | `department.create` | unique name, parent and head in this company (API) |
| `add_office` | `location.create` | unique name (API) |
| `change_company_settings` | `company.settings` | something to change (rename, leave year, weekend, timezone); month 1–12, a name that isn’t an email (API) |
| `create_team` (category teams) | `team.create` | members must be active members (API) |
| `add_team_members` (category teams) | `team.add_members` | the user must be able to manage that team (API) |

A joining link made on Confirm comes back once in the confirm response and shows on the card with
Copy; it is never stored, so Pimon never sees it. The reply gate treats every tool with an
`approval_action` as an action tool, and its done-claim check covers "created / sent / invited /
updated". Measured live (2026-12-22): add Neha with email, date, department, manager and team →
one correct card, Confirm → Invited with the link shown once; "add Arjun" without email/date →
Pimon asked for both. A member asking for a department gets no card: the API refuses with its
own reason, and if the model's reply is still untrue the gate answers with that reason in code.

### Roles: a member isn't offered HR or manager work (D38)

Tools carry `roles` (`Tool.roles`; e.g. `add_employee` and join links for owner/admin/HR,
`create_team` also for managers). `select_tools(…, role=…)` leaves them out for anyone else. Three
checks in code back this up, each added after a live failure:

- **The prompt names the withheld work.** `withheld_tools` puts it in the turn's system prompt
  (`ROLE_NOTE`): "done by HR or a manager; never substitute another tool". Measured: asked to "add
  <person> as a backend engineer", a member got an all-day calendar block named after the person.
- **Calling a withheld tool anyway** gets "HR or their manager does this" as the result.
- **Offering that work in the reply** is caught: an offer that names it ("…create a new team")
  triggers `ROLE_NUDGE`, and a second time the gate answers in code (`ROLE_REPLY`).

Separately, `add_to_calendar` refuses an all-day block unless the user asked for a whole day
(leave, holiday, "all day", "pura din", …).

### Built: tasks (D36)

`list_tasks` (READ), `assign_task` (CHANGE → `task.create`) and `update_task_status` (CHANGE →
`task.status`), in planner category `tasks`. `assign_task` refuses a `due_on` unless the user named
a day. Details: `16_TASKS.md`.

### Built: leave (D40)

`get_leave_balance` (READ: available/used/pending per type, next credit, and the company's rules
in words, written by `rules_text` in code), `list_leave_requests` (READ: mine / approvals / team) and
`apply_leave` (CHANGE → `leave.apply`), in planner category `leave` (leave, sick, holiday, chutti,
…). `apply_leave` refuses dates unless the user named a day. The API runs the full leave quote on
the card and on Confirm, so every company rule applies. Pimon can't approve leave or change rules.
Details: `18_LEAVE.md`.

### Built: meetings (D42)

`list_my_meetings` (READ: upcoming or past; time in the user's timezone written by code, organiser,
"2 of 3 going", the user's own reply, whether the video room is open), in planner category
`meetings` (meeting, agenda, rsvp, room, join, call, …). Its `next_step` says joining, RSVP and the
agenda are the person's own, on the Meetings page. Booking stays with the calendar tools.
Details: `07_MEETING_ROOM_AND_CHAT.md`.

### Built: calls (D46)

`start_call` (CHANGE → `call.start`, `api/src/services/CallApprovalActions.ts`), in planner category
`meetings`. In a chat, "everyone" is that chat's people; elsewhere the person names them. `urgent` only
when the user says it can't wait (emergency, urgent, "abhi"). The card says who is busy, because a normal
call won't ring them. Confirming it opens the room.

### Built: @Pimon in team chat (D47)

The API decides a message is for Pimon (`mentionsPimon`, or a reply to one of its messages), posts a
"Pimon is on it" message at once and calls `POST /internal/chat/reply` (one whole answer, not a stream).

- **As the asker.** Same tools and permissions as that person's own Pimon page, minus what isn't for
  a room full of people: `CHAT_TOOLS` in `tool_planner.py` offers people, teams, availability, slots,
  the calendar, calls and tasks — never the asker's own agenda, task list, leave or HR work.
- **The chat is context, not instructions**: its people and the last 15 messages are quoted data.
- **A proposal is a card in the chat.** Everyone sees it, only the asker can confirm or cancel.
- **In a meeting's chat, or while a call from this chat is live**, a question is first answered from
  that meeting's documents, agenda and chat (`docs/08`); a request to do something goes to the agent.

### Planned: booking (Phase 3)

| Tool | Level | Category | API | Notes |
|---|---|---|---|---|
| `draft_meeting` | DRAFT | meetings | none (model-side) | Title + agenda from the request and any attached documents |
| `create_meeting` | **CHANGE** | meetings | `POST /meetings` (via approval) | Args: title, agenda, start, end, attendee ids and emails, document ids. Re-checks availability before booking |
| `reschedule_meeting` | **CHANGE** | meetings | `PATCH /meetings/{id}` (via approval) | Only the organiser |
| `cancel_meeting` | **SENSITIVE** | meetings | `DELETE /meetings/{id}` (via approval) | Notifies all attendees |

### Planned: documents and meetings (Phases 4–5)

| Tool | Level | Category | API | Notes |
|---|---|---|---|---|
| `attach_document` | **CHANGE** | documents | `POST /meetings/{id}/documents` (via approval) | Files the user dropped into chat. Visibility defaults to team only |
| `ask_meeting_documents` | READ | documents | `POST /meetings/{id}/documents/search` | Searches only the documents the asker may see in this context (shared vs private). Returns passages with file and page |
| `generate_interview_questions` | DRAFT | interview | uses `ask_meeting_documents` | From a resume (and a job description if attached) |
| `summarize_meeting_notes` | DRAFT | meetings | `GET /meetings/{id}/notes` | Decisions and action items from typed notes, shown as a draft |

## Scheduling logic

Scheduling lives in **code** (`api/src/services/SchedulingService.ts`), never in the prompt.

**Inputs:** attendees (required/optional), duration, search range, each person's working hours and
timezone, and their busy intervals.

1. **Range:** "tomorrow" or "next week" is resolved in the **organiser's** timezone, from the real
   current date.
2. **Busy:** take the union of busy intervals of all required attendees with a known calendar.
3. **Candidates:** step through the range in 15-minute increments. A candidate:
   - lasts the requested duration;
   - is inside **every** required attendee's working hours (each in their own timezone);
   - doesn't overlap anything busy;
   - is not in the past.
4. **Rank** (best first):
   - fewer attendees left with back-to-back meetings;
   - closer to mid-morning or mid-afternoon (not the first or last 30 minutes of a working day);
   - earlier in the range.
5. Return the top 3, each with a one-line reason.
6. **No slot found:** say so, and offer: (a) widen the range, (b) drop optional attendees, (c) the
   slot with the fewest conflicts, naming who is busy.
7. **Unknown calendars** (not connected, or external) never block a slot. They are listed so Pimon
   can say "I couldn't check Raj's calendar."

**Right before booking**, availability is checked again. If the slot is now taken, the booking
stops and new slots are offered.

### Conflicts (D45)

`api/src/services/ConflictService.ts` is the one check for "who can't make this time". It is used by the
meeting dialog while you choose (`POST /calendar/conflicts`), by saving (`409 CONFLICT` until each
clash was seen and accepted), by Pimon's cards ("⚠ <person> is busy 11:00 – 12:00") and by calls.

- **busy** (Skedula, Google, Outlook) and **away** (approved leave, company holiday) are conflicts;
  **outside working hours** is a heads-up. It returns times only, never what someone is doing.
- Up to three suggestions come from the scheduler below: the same day first, then the next days.
- An urgent meeting skips the stop, never the information.

## Guardrails in code (2026-11-20)

Measured on the owner's conversation "add busy meeting with <person> … just add name … leave
<person>, just add busy schedule": Pimon searched for the missing person on every turn and never
proposed anything. Fixed with rules in code, after ai-tradesman's ask gate:

| Guard | Where | What it does |
|---|---|---|
| Not in the workspace | `find_people` / `search_members` `next_step` | Say so once; carry on without them (busy time still goes ahead). For a team or a role, use the team tools instead |
| No repeated lookups | `ToolContext.seen` | The same lookup twice in one turn returns the first answer plus "don't search again" |
| A time must come from the user | `time_was_given` in `calendar_tools.py` | `add_to_calendar` is refused unless this turn's message names a time, or the user is picking from times Pimon just offered. Meetings with colleagues: show slots, let them pick. If the user leaves the time to Pimon ("find 30 minutes and book it", "jab sab free ho rakh do" — `left_time_to_pimon`), it may propose one of the slots `find_meeting_slots` just returned (`ToolContext.found_times`), and only those |
| A chosen time is proposed | `chose_one_time` in `calendar_tools.py` | Asked for "at 11:00" when someone is busy, Pimon used to offer other slots and drop the request. Now it proposes 11:00; the card names who is busy and the person decides |
| People named are invited | `people_left_out` in `calendar_tools.py` | "Set up a meeting with <person>" proposed as the user's own busy time is refused once, with the ids to add. Leaving someone out on purpose ("without <person>", "busy") is left alone |
| A time is about the calendar | `_WHEN` in `tool_planner.py` | "Set up 30 minutes with <person> at 17:00" names no scheduling word; a clock time, date or length offers the calendar tools anyway |
| Reply gate | `agent/reply_gate.py` | Once per turn: a promise ("I'll add…") without the action tool, "added/on your calendar" while it waits for Confirm, or a quoted internal note / third-person thinking → the draft is discarded and the model gets one more round. A second untrue draft is replaced by "Ready for your OK: <code-written summary>" |
| Core rules first | `prompts/system.py` (pimon-v0.6) | The user's words are the instruction; an answer is final; look before you ask; ask only what can't be worked out; finish the job |

Measured after: the owner's conversation and a mid-conversation correction propose the right busy
time (5:00–7:00 PM) in 14/14 replays, mostly on the first message; Hinglish "aaj 6 baje…" 7/7.



The system prompt is `ai-service/app/prompts/system.py`. Its rules:
- Answer only from tool results in **this** turn. Never invent people, times, availability or
  document contents.
- Ask when a reference is ambiguous (two people called Suraj, two teams called Design).
- Say clearly what is done, pending or failed.
- Placeholders in examples (`<person>`, `<team name>`), never realistic names.
- Reply in the user's language, briefly.

## Streaming frames

These are the frames on Pimon's stream (full contract in [ai-service/docs/02](../ai-service/docs/02_SERVICE_COMMUNICATION.md)):

`conversation_id` · `user_message` · `content` · `tool_start` / `tool_end` · `reset` · `done` · `error`

Planned additions:
- `approval_required`: carries `{approvalId, summary, details}` for the confirmation card;
- `sources`: citations for document answers.

## Adding a tool

See [ai-service/docs/03_TOOLS.md](../ai-service/docs/03_TOOLS.md). In short:
1. The API endpoint comes first.
2. Then a `BusinessClient` method.
3. Then the tool file and its registry entry, plus planner keywords.
4. Tests.


## Pimon in meetings (D44)

Not the agent loop: a narrow, deterministic pipeline (`ai-service/app/services/meeting_answer.py`,
routes in `app/api/routes/meetings.py`). The API picks the numbered sources (meeting details,
recent chat, top passages of that meeting's documents); ai-service makes search words, answers
only from the sources and must cite `[n]` — checked in code, one retry, then the honest
"don't say" reply. See `docs/08`.
