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

### Approval flow (planned, Phase 3)

1. Pimon calls a CHANGE tool. Instead of running it, the API creates an **ApprovalRequest** holding
   the **exact** operation and its hash.
2. A new SSE frame `approval_required` brings a **confirmation card** into the chat. It shows what
   will happen, in plain words.
3. The user clicks **Confirm**. The API re-validates, re-checks permissions (and availability, for
   meetings), and executes once (idempotent).
4. Pimon receives the real result and reports it. **Reject** or expiry (15 minutes): nothing
   happens, and Pimon says so.
5. If anything in the operation changes (time, attendees), a new approval is needed.

Until Phase 3 lands, the loop refuses CHANGE and SENSITIVE tools, and Pimon explains that it can't
do that yet.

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

### Planned: people and availability (Phase 2)

| Tool | Level | Category | API | Args → returns |
|---|---|---|---|---|
| `find_people` | READ | people | `GET /people/resolve?q=` | `names[]` → each name resolves to a member, several candidates (Pimon asks which), or nothing (Pimon asks for an email). Replaces `search_members` for scheduling |
| `check_availability` | READ | calendar | `POST /calendar/availability` | `user_ids[], range` → busy intervals per person, plus `unknown[]` for anyone without a connected calendar |
| `find_meeting_slots` | READ | calendar | `POST /calendar/slots` | `attendee_ids[], duration_min, range, optional_ids[]` → top 3 ranked slots, with the reason each was chosen |
| `list_my_meetings` | READ | meetings | `GET /meetings?from&to` | Upcoming meetings, for "what's on tomorrow?" and for rescheduling |
| `get_meeting` | READ | meetings | `GET /meetings/{id}` | Details, attendees, RSVPs, documents |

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

## Prompt rules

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
