# 00 · Skedula master blueprint

The one document that describes the whole product end to end: what it must do, how it is built,
how data and requests move, how it is secured and run, and the order we build the rest in.
It is written from three sources: the design PDF
([design/Schedula-SaaS-design.pdf](design/Schedula-SaaS-design.pdf), 16 screens + the system
workflow), the code as it is on 2026-12-17, and the numbered docs 01–14 (which keep the detail;
this file links to them instead of repeating them).

**Status legend:** ✅ built and tested · 🟡 partly built · 🔜 planned (phase number) · ❓ open
decision (see §17).

Contents: [1 Product](#1-product-and-requirements) · [2 Business model](#2-business-model) ·
[3 System architecture](#3-system-architecture) · [4 Backend (API)](#4-backend-api) ·
[5 AI service (Pimon)](#5-ai-service-pimon) · [6 Frontend](#6-frontend) ·
[7 Database schema](#7-database-schema) · [8 Database operations](#8-database-operations-and-maintenance) ·
[9 Redis](#9-redis-cache-queues-realtime-limits) · [10 API catalogue](#10-api-catalogue-end-to-end) ·
[11 Realtime](#11-realtime-events) · [12 Security](#12-security) · [13 Workflows](#13-end-to-end-workflows) ·
[14 Quality](#14-testing-and-quality) · [15 DevOps](#15-environments-deployment-and-operations) ·
[16 Build plan](#16-build-plan-from-here) · [17 Open decisions](#17-open-decisions)

---

## 1. Product and requirements

### 1.1 What it is

A workspace for a company's teams: **team chat**, **calendars**, **meetings in its own video
room**, and **Pimon**, an AI assistant that turns one sentence ("30 min with Suraj and Raj kal 3
baje") into a booked meeting — checking everyone's calendar, asking before it changes anything,
and later answering questions in the meeting from the attached documents, with sources.
Scope detail: [01_PRODUCT_SCOPE.md](01_PRODUCT_SCOPE.md).

### 1.2 Users and roles

| Who | What they do | Role in code |
|---|---|---|
| Workspace owner | Creates the company workspace, billing, everything | `OWNER` |
| Admin | Invites/removes people, settings (not owners/admins) | `ADMIN` |
| Manager | Manages any team | `MANAGER` |
| Member | Chat, teams they lead, schedule, meetings, docs | `MEMBER` |
| Team lead | Manages their own team(s) | `TeamRole.LEAD` |
| Guest (🔜 P5) | Joins one meeting by link; sees only "All attendees" docs | guest session |

The full permission matrix is in [10_SECURITY_AND_PRIVACY.md](10_SECURITY_AND_PRIVACY.md#roles-and-permissions-v1).

### 1.3 Functional requirements

IDs are stable; tests and PRs refer to them.

| ID | Requirement | Status |
|---|---|---|
| **Identity & workspace** | | |
| FR-1 | Sign in with a work Google or Microsoft account (OAuth 2.0 + PKCE); calendar consent asked at the same time | ✅ (real provider test needs credentials) |
| FR-2 | Create a workspace (name, timezone) locked to the creator's company email domain; creator is Owner | ✅ |
| FR-3 | Invite by single-use email invite or a 7-day link; only the workspace's domain can join | ✅ |
| FR-4 | Belong to several workspaces and switch between them | ✅ |
| FR-5 | Manage people: change role, deactivate; at least one Owner always remains | ✅ |
| **Teams & chat** | | |
| FR-6 | Teams with leads and members; any member can create one and leads it | ✅ |
| FR-7 | Every team has a channel; direct messages; groups | ✅ |
| FR-8 | Messages: reply, edit, delete, reactions, read state, unread counts, "Seen" | ✅ |
| FR-9 | Files in chat (type checked from bytes, 25 MB), served only after an access check | ✅ |
| FR-10 | Live updates (new messages, typing, presence) | ✅ |
| **Calendar & scheduling** | | |
| FR-11 | Connect Google/Microsoft calendar; reconnect when access breaks | ✅ |
| FR-12 | Working hours and timezone per person | ✅ |
| FR-13 | My calendar: day / week / month of own events, search, filters by kind, Today / Coming up | ✅ |
| FR-14 | Add a meeting (with colleagues) or busy time (private) on Skedula's own calendar; edit/remove own | ✅ |
| FR-15 | Find a time: ranked slots inside everyone's working hours; unknown calendars never called free | ✅ |
| FR-16 | Book a meeting: real calendar event in the organiser's Google/Outlook + email invites + room link | 🔜 P3 |
| FR-17 | Reschedule / cancel a booked meeting, attendees notified | 🔜 P3 |
| **Pimon** | | |
| FR-18 | Chat with Pimon in plain English/Hindi/Hinglish; history, rename, delete | ✅ |
| FR-19 | Pimon looks up teams, people, availability, slots, own agenda — only what the user may see | ✅ |
| FR-20 | Every change Pimon proposes needs the person's Confirm on an approval card (15 min expiry) | ✅ |
| FR-21 | Pimon books/reschedules/cancels meetings through approvals | 🔜 P3 |
| **Meetings & documents** | | |
| FR-22 | Meetings page: upcoming (Join) and past (recap, docs, recording, action items), searchable | 🔜 P4 |
| FR-23 | Attach documents to a meeting (PDF/DOCX/PPTX/TXT/MD) with visibility Team only / All attendees | 🔜 P4 |
| FR-24 | Documents library across meetings, status "Ready for Pimon" | 🔜 P4 |
| FR-25 | Meeting room: video (LiveKit), shared chat, private Pimon panel answering from docs with sources | 🔜 P5 |
| FR-26 | Guests join one meeting by link with limited access | 🔜 P5 |
| FR-27 | Recap after the meeting: summary, decisions, action items with owners (draft → confirm) | 🔜 P5–6 |
| FR-28 | Pimon answers across past meetings and all allowed documents | 🔜 P6 |
| **SaaS** | | |
| FR-29 | Settings: profile, workspace, integrations, working hours, Pimon permissions, security, billing | 🟡 (working hours + connection on Calendar page) |
| FR-30 | Plans, seats and Pimon usage metering; upgrade, invoices | 🔜 P7 |
| FR-31 | Public pricing page | 🔜 P7 |

### 1.4 Non-functional requirements

| ID | Requirement | Target / how |
|---|---|---|
| NFR-1 Security | No access across workspaces; every request re-checks membership | Tenant scoping + 404 for foreign ids (§12) |
| NFR-2 Truthfulness | Pimon never states an action happened unless a tool confirmed it | Reply gate + approvals (§5.5) |
| NFR-3 Latency | Pimon first token < 2.5 s (median), API p95 < 300 ms for reads | Measured in e2e `pimon.mjs` (median 1.8–2.8 s today) |
| NFR-4 Correct time | All date/time maths in code, DST-correct, per-person timezone | `SchedulingService`, `zonedDate.ts` |
| NFR-5 Availability | Single box now; horizontal scale needs Redis (§9) | 99.5 % target at launch |
| NFR-6 Privacy | Colleagues see busy times only; own event titles only to self; files never public | §12.6 |
| NFR-7 Accessibility | Keyboard reachable, labels, reduced motion respected, phone width | Frontend rules in CLAUDE.md |
| NFR-8 Languages | Understands Hinglish ("kal", "baje", "khali") | Planner keywords + prompt |
| NFR-9 Cost control | Per-user rate limits on everything that costs per call | `rateLimiters.ts` (§12.8) |
| NFR-10 Auditability | Consequential actions recorded with source manual/pimon | `AuditEvent` |

---

## 2. Business model

The pricing page (design screen 16) defines three plans; **prices are placeholders** for the owner
to set (❓ D-6).

| Plan | Price | Limits | For |
|---|---|---|---|
| Starter | ₹0 forever | up to 5 people · team chat & teams · 100 Pimon requests/month · Google calendar | trying Pimon |
| Team (most popular) | ₹[price] / seat / month, yearly −20 %, 14-day trial | unlimited people · Google + Microsoft · meeting room with recording · answers from meeting docs · 5,000 Pimon requests/month | teams that meet daily |
| Enterprise | custom | SSO & domain controls · retention rules · choice of AI model · dedicated support | companies with security needs |

**What we meter (value metrics):** seats (active members) and **Pimon requests** (one per
user message to Pimon, including meeting questions).

**Cost drivers per workspace** (what pricing must cover):

| Driver | Unit | Notes |
|---|---|---|
| LLM | tokens per Pimon request (≈ 2–4 k in, 0.3 k out today, up to 6 tool rounds) | model set in `ai-service/.env`; a larger model costs more per token |
| Embeddings (P4) | tokens per document page | one-off per upload |
| Video (P5) | participant-minutes (LiveKit) | biggest variable cost; recording adds storage |
| Storage | GB of files + recordings | local disk now → S3-compatible |
| Email (P3) | invites / notifications | transactional provider |

**How it is enforced (🔜 P7):** a `Subscription` and `UsageCounter` per workspace (§7.3);
requests over the plan return a clear 402 with "upgrade" — never silent failure. Usage counters
live in Redis and are flushed to Postgres (§9). Billing provider: Razorpay for INR (❓ D-7).

**Go-to-market:** free Starter → invite team (domain lock makes the workspace the company's own)
→ meetings booked by Pimon show "Scheduled with Skedula" → Team plan when the team relies on
the room and docs. Enterprise via sales.

---

## 3. System architecture

### 3.1 Context

```mermaid
flowchart LR
  user([Member / Guest]) -->|HTTPS + WebSocket| web[web · React SPA]
  web -->|/api/app/* · cookies + CSRF| api[api · Express + Prisma]
  web -. WebRTC token .-> lk[(LiveKit · P5)]
  api -->|/internal/* · service key + acting user| ai[ai-service · FastAPI · Pimon]
  ai -->|BusinessClient → /api/app/* as the same user| api
  ai -->|OpenAI-compatible| llm[(LLM · NVIDIA NIM)]
  api --> pg[(PostgreSQL 15 · + pgvector P4)]
  ai -->|ai_conversations / ai_messages only| pg
  api --> redis[(Redis)]
  api -->|OAuth + REST| prov[(Google / Microsoft)]
  api --> files[(File storage · disk → S3)]
```

**The rule that matters most:** Pimon has no data of its own and no shortcut around permissions.
It reads and writes only `ai_conversations` / `ai_messages`; everything else goes back through
the API **as the person who asked**, so the same checks run every time.

### 3.2 Containers

| Service | Tech | Port (local) | Owns |
|---|---|---|---|
| `web` | React 19 + Vite 8 + TypeScript, Tailwind v4, shadcn/ui (Base UI), Zustand, three.js orb | 4051 | nothing; UI only |
| `api` | Node + Express 5 + TypeScript, Prisma 5, Socket.IO 4, zod, Swagger | 4050 | all business data, schema, auth, realtime, files |
| `ai-service` | Python 3.13 + FastAPI, asyncpg, Pydantic, OpenAI SDK | 4053 | Pimon's loop, tools, prompts, its two tables |
| `postgres` | PostgreSQL 15 (pgvector from P4) | 5434 (docker) / 5432 (native) | data |
| `redis` ✅ | Redis 7 | 6380 (docker, host) | rate limits, job queue, socket adapter, locks (§9) |
| `livekit` 🔜 | LiveKit Cloud or self-hosted | — | media |

Detail: [03_ARCHITECTURE.md](03_ARCHITECTURE.md).

### 3.3 Why this shape

- **Modular monolith per service** — one API process with clear modules; split only on a
  measured reason.
- **AI isolated** — the LLM side can fail, be slow or be swapped (model in `.env`) without
  touching business data; its output is untrusted input to the API.
- **Push-only realtime** — every write is a REST call (validated, access-checked, saved), then
  `emitToUsers` pushes; sockets never write data.

---

## 4. Backend (API)

### 4.1 Layers

```
routes/app/<module>.ts      HTTP: zod validation, Swagger JSDoc, status codes  (controller)
middleware/                 csrf → idempotency → authenticateUser/Identity → requireRole → rate limiters
services/<Name>Service.ts   domain logic, permission helpers (canManageTeam), transactions
services/calendar/*, oauth/* provider adapters behind interfaces
lib/prisma.ts               data access (Prisma client)
realtime/socket.ts          Socket.IO server, emitToUsers, presence
utils/                      sessionToken, secretEncryption, fileType, internalServiceKey
```

### 4.2 Object model (OOP) and patterns

The code uses **TypeScript interfaces + module functions** (not class hierarchies). Polymorphism
lives behind interfaces; new modules follow the same style.

```mermaid
classDiagram
  class CalendarProvider {
    <<interface>>
    +getBusy(token, email, from, to) BusyInterval[]
    +listEvents(token, from, to) CalendarEvent[]
  }
  CalendarProvider <|.. googleCalendar
  CalendarProvider <|.. microsoftCalendar
  class CalendarService { +peopleIn() +availabilityFor() +myEvents() +myCalendarStatus() }
  class SchedulingService { +findSlots() +dayRangeInZone() +zonedToUtc() }
  class ApprovalService { -ACTIONS: Map~action, ActionDef~ +propose() +approve() }
  class ActionDef { <<interface>> +validate() +describe() +execute() }
  class CalendarEntryService { +validateEntry() +createEntry() +updateEntry() +entriesInvolving() }
  class StorageService { <<adapter>> +put() +get() +delete() }
  class AiServiceClient { <<gateway>> +createConversation() +generateStream() }
  CalendarService --> CalendarProvider : strategy per account
  ApprovalService --> ActionDef : command registry
  ActionDef <|.. calendarEntryCreate
  calendarEntryCreate --> CalendarEntryService
  CalendarService --> CalendarEntryService : Skedula busy
```

| Pattern | Where | Why |
|---|---|---|
| Strategy | `CalendarProvider` (Google, Microsoft); OAuth providers | one scheduling code path, any provider |
| Command + registry | `ApprovalService.ACTIONS` (`validate` / `describe` / `execute`) | only registered actions can ever be approved; each re-validates at confirm |
| Adapter | `StorageService` (disk today, S3 later) | swap storage without touching routes |
| Gateway | `AiServiceClient`, `BusinessClient` (Python) | one place for headers, keys, URL encoding |
| Chain of responsibility | Express middleware chain | CSRF, idempotency, auth, roles, limits in fixed order |
| Pure domain functions | `SchedulingService.findSlots` | deterministic, fully unit-tested (DST, zones) |

### 4.3 Modules (built)

| Module | Route file | Service | Notes |
|---|---|---|---|
| Auth & sessions | `auth.ts`, `oauth.ts` | `SessionService`, `oauth/*` | PKCE + signed state cookie; dev password only behind `ALLOW_PASSWORD_LOGIN` |
| Workspace | `organizations.ts` | `OrganizationService` | domain lock |
| Invitations | `invitations.ts` | `InvitationService` | `workspaceDomainFor` / `emailAllowedIn` |
| Members | `members.ts` | — | roles, deactivate, last-owner guard |
| Teams | `teams.ts` | `TeamService` | `canManageTeam` |
| Chat | `chat.ts` | `ChatService`, `StorageService` | realtime pushes |
| Calendar | `calendar.ts`, `calendarEntries.ts` | `CalendarService`, `SchedulingService`, `CalendarEntryService` | free/busy only for colleagues |
| People | `people.ts` | — | name → member resolution for Pimon |
| Pimon proxy | `ai.ts` | `AiServiceClient` | SSE pipe, `conversation_id` frame |
| Approvals | `approvals.ts` | `ApprovalService` | internal key can never approve |
| Profile | `profile.ts` | — | |

### 4.4 Cross-cutting rules

- **Validation:** zod on every body/query/param; 400 = `{ message, errors? }`.
- **Errors:** 401 no session · 403 allowed to see but not to do · **404 for anything in another
  workspace** · 409 state conflict · 410 expired · 429 rate limited · 500 generic message only.
- **Idempotency:** writes with `X-Idempotency-Key` are replayed for 10 min (`IdempotencyKey`);
  Pimon always sends one (conversation + turn).
- **Audit:** `recordAuditEvent(req, {action, entityType, entityId, metadata})` on consequential
  actions; `source` = manual or pimon. Never throws.
- **Swagger** on every `/api/app` route; jest tests per route file.

---

## 5. AI service (Pimon)

### 5.1 Classes

```mermaid
classDiagram
  class GenerationService { +generate() +generate_stream() -_turn() }
  class AgentService { +run(actor, conversation_id, history, message) }
  class ConversationService { +create() +list_for() +rename() +delete() +list_messages() }
  class ConversationRepository
  class MessageRepository
  class LLMClient { +stream(messages, tools, require_tool) }
  class BusinessClient { +request() +resolve_people() +meeting_slots() +my_events() +create_approval() }
  class Tool { name; args_model; handler; level; category; progress_label; approval_action }
  class ToolContext { actor; client; seen; user_message; last_reply }
  class ReplyGate { <<module>> +check_reply() }
  class ToolPlanner { <<module>> +select_tools() +requires_lookup() }
  GenerationService --> AgentService
  GenerationService --> ConversationService
  ConversationService --> ConversationRepository
  ConversationService --> MessageRepository
  AgentService --> LLMClient
  AgentService --> ToolPlanner
  AgentService --> ReplyGate
  AgentService --> Tool : executes via registry
  Tool --> ToolContext
  ToolContext --> BusinessClient
```

### 5.2 One turn

1. API forwards the message with `X-User-Id` / `X-Organization-Id` (internal key).
2. Load the user (`/auth/me`) → system prompt (name, role, timezone, **date table** for "kal").
3. **Plan tools**: only the categories the message needs (`tool_planner.py`).
4. **Force a lookup** on round 1 for people/team/scheduling words, so names are never invented.
5. **Loop** (≤ `MAX_TOOL_ROUNDS`): validate args (Pydantic) → check action level → READ tools in
   parallel, changes one at a time → results back to the model.
6. **Reply gate** checks the final text (§5.5) → stream to the browser (`content`, `tool_start`,
   `tool_end`, `approval_required`, `reset`, `done`, `error`).
7. Save the message, tool rows and reply in `ai_messages`.

### 5.3 Tools

| Tool | Level | Category | Calls |
|---|---|---|---|
| `list_teams`, `get_team_members`, `search_members` | READ | teams | `/teams`, `/members` |
| `find_people` | READ | calendar | `/people/resolve` |
| `my_agenda` | READ | calendar | `/calendar/events` (own only) |
| `check_availability` | READ | calendar | `/calendar/availability` |
| `find_meeting_slots` | READ | calendar | `/calendar/slots` |
| `add_to_calendar` | CHANGE (approval) | calendar | `/approvals` → `/calendar/entries` on Confirm |
| 🔜 `book_meeting`, `reschedule_meeting` | CHANGE | calendar | `/approvals` → `/meetings` |
| 🔜 `cancel_meeting` | SENSITIVE | calendar | `/approvals` |
| 🔜 `ask_meeting_documents` | READ | documents | `/meetings/{id}/documents/search` |
| 🔜 `draft_agenda`, `interview_questions` | DRAFT | meetings | none (text only) |

Rule: a tool is narrow and typed; never a generic "call any endpoint". Catalogue detail:
[06_PIMON_AGENT_AND_TOOLS.md](06_PIMON_AGENT_AND_TOOLS.md).

### 5.4 Action levels and approvals

READ and DRAFT run freely. CHANGE/SENSITIVE tools declare `approval_action`; the handler only
**builds** the operation, the loop proposes it (`POST /approvals`), the person confirms in the
app, the API re-validates and runs it once. A CHANGE tool without `approval_action` is refused.

### 5.5 Guardrails in code (measured failures, fixed in code — not prompt)

| Guard | Stops |
|---|---|
| `next_step` on not-found people | asking for the same person every turn |
| `ToolContext.seen` | repeating the same lookup in one turn |
| `time_was_given` | proposing a time nobody gave or picked |
| `reply_gate.check_reply` | "I'll add it" without acting; "added" while it waits for Confirm; quoting internal notes; third-person thinking |
| Honest fallback | a second untrue draft is replaced by "Ready for your OK: <code-written summary>" |

### 5.6 Model

Configured in `ai-service/.env`. Current (D32): main `OPENAI_MODEL=nvidia/nemotron-3.5-super-vl-120b-a12b`,
thinking off (Pimon suite 18/18, median 2.3 s), with `OPENAI_FALLBACK_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b`.
When the main model's request fails (NVIDIA "DEGRADED", 429, 5xx, timeout) the same turn goes to the
fallback and the main model is skipped for `LLM_FALLBACK_COOLDOWN_SECONDS` (300), then tried again
(`services/llm_client.py`). A reply that has started streaming is never retried. **The ai-service
image must be rebuilt to pick up code changes; `.env` changes need the container recreated.**

### 5.7 Documents and answers (RAG, 🔜 P4–5)

Upload → api stores file (`StorageService`) → ai-service `POST /internal/documents/{id}/index`
extracts text with page numbers → ~800-token chunks, 100 overlap, by paragraph → embeds → sends
chunks back → **api** saves `DocumentChunk` (pgvector) → status Ready. Questions run a **hybrid
search** (pgvector cosine + Postgres full-text, merged, top 6) **over allowed documents only**;
Pimon answers only from those passages and cites "file, p. N"; nothing found → "The documents
don't say." Visibility matrix: [08_DOCUMENTS_AND_RAG.md](08_DOCUMENTS_AND_RAG.md).

---

## 6. Frontend

### 6.1 Structure

```
src/pages/          one lazy-loaded page per route (App.tsx)
src/components/     ui/ (shadcn, Base UI) · shared/ · chat/ · calendar/ · pimon/ (orb, approval card) · people/ · landing/
src/store/          useChatStore (chat + realtime), usePimonStore (stream, approvals)
src/lib/            api.ts (all HTTP: cookies, CSRF, single-flight refresh) · socket.ts · navigation.ts · zonedDate.ts · theme.ts
src/types/          one file per API area
src/contexts/       AuthContext (me, workspaces, sign-in/out)
```

Only two raw network paths exist: `lib/api.ts` (everything) and the Pimon SSE stream in
`usePimonStore.ts`. One socket, opened once by `ChatRealtime`.

### 6.2 Routes and screens (design PDF ↔ code)

| # | Screen | Route | Status |
|---|---|---|---|
| 01 | Landing | `/` | ✅ |
| 02 | Sign in / up | `/sign-in`, `/sign-up` | ✅ |
| 03 | Onboarding | `/onboarding`, `/invite/:token` | ✅ |
| 04 | Home | `/app` (Today from real events) | ✅ |
| 05 | Pimon | `/app/pimon` | ✅ (booking P3) |
| 06 | Team chat | `/app/chat/:id` | ✅ |
| 07–08 | Teams, Team detail | `/app/teams[/:id]` | ✅ |
| 09 | People | `/app/people` (table: teams, role, calendar; search, role filters, inline invite) | ✅ |
| 10 | Calendar & Find a time | `/app/calendar` (week view; Find a time in the side column; settings sheet) | ✅ |
| 11 | Meeting room | `/app/meetings/:id` (live) | 🔜 P5 |
| 12 | Meetings & history | `/app/meetings?tab=upcoming\|past` | 🔜 P4 |
| 13 | Meeting recap | `/app/meetings/:id` (ended) | 🔜 P5–6 |
| 14 | Documents | `/app/documents` | 🔜 P4 |
| 15 | Settings | `/app/settings/:section` | 🔜 P6 (parts on Calendar today) |
| 16 | Pricing | `/pricing` | 🔜 P7 |

### 6.3 Design system ✅ D-2 decided (D30, D31)

**The design PDF's own look, "Glass"** (D30; source `docs/design/schedula-design.html`): frosted
translucent panels over a fixed indigo/violet/cyan aurora, 1px hairline borders, Inter, the
indigo→violet gradient on primary buttons and the logo, amber only for "Needs your OK" and "Soon".
Screen layouts follow the PDF (D29). **Pimon is a 3D character** (D31): a jelly-glass bubble with a
face, hands and feet that waves hello. The rules stay: colours only from tokens in `index.css` for
both modes, no hex in components, one orchestrated motion per page, `prefers-reduced-motion`,
phone width, shadcn components only.

---

## 7. Database schema

PostgreSQL 15 through Prisma (`api/prisma/schema.prisma`). Conventions: UUID ids; every table
has `createdAt` / `updatedAt`; organization-owned tables carry `organizationId` with an index
starting with it; tables ai-service reads use snake_case (`@@map`). Every change is a migration
(`prisma migrate dev`), **never** `db push`.

### 7.1 Entity map

```mermaid
erDiagram
  Organization ||--o{ OrganizationMembership : has
  User ||--o{ OrganizationMembership : joins
  Organization ||--o{ Team : has
  Team ||--o{ TeamMembership : has
  User ||--o{ TeamMembership : in
  User ||--o{ ConnectedAccount : connects
  User ||--o{ UserSession : signs_in
  Organization ||--o{ Invitation : sends
  Organization ||--o{ UserPreference : per_user
  Team ||--o| Conversation : channel
  Organization ||--o{ Conversation : has
  Conversation ||--o{ ConversationMember : has
  Conversation ||--o{ Message : has
  Message ||--o{ MessageAttachment : has
  Message ||--o{ MessageReaction : has
  Organization ||--o{ CalendarEntry : has
  CalendarEntry ||--o{ CalendarEntryAttendee : invites
  Organization ||--o{ ApprovalRequest : has
  Organization ||--o{ AuditEvent : logs
  User ||--o{ AiConversation : talks
  AiConversation ||--o{ AiMessage : has
```

### 7.2 Tables (built)

| Table | Key columns | Constraints / indexes |
|---|---|---|
| **Organization** | name, slug, timezone (default UTC), isActive, emailDomain, autoJoinDomain, autoJoinEnabled | slug unique |
| **User** | email, passwordHash? (dev only), firstName, lastName, avatarUrl, timezone?, isActive | email unique |
| **OrganizationMembership** | organizationId, userId, role `OWNER\|ADMIN\|MANAGER\|MEMBER`, isActive | unique (org, user) · idx userId |
| **Team** | organizationId, name, description | unique (org, name) · idx org |
| **TeamMembership** | teamId, userId, role `LEAD\|MEMBER` | unique (team, user) · idx userId |
| **ConnectedAccount** | userId, provider `GOOGLE\|MICROSOFT`, providerAccountId, email, scopes[], accessTokenEnc, refreshTokenEnc (AES-256-GCM), expiresAt, status active/revoked | unique (provider, providerAccountId) · idx userId |
| **Invitation** | organizationId, email? (null = link), role, tokenHash, invitedById, expiresAt, acceptedAt/By, revokedAt | tokenHash unique · idx (org, createdAt) |
| **UserSession** | userId, organizationId?, tokenHash (sha256 of refresh token), expiresAt | tokenHash unique · idx userId |
| **UserPreference** | organizationId, userId, workDays int[], workStart, workEnd | unique (org, user) · idx org |
| **IdempotencyKey** | id = key, organizationId, userId, requestHash, responseStatus, responseBody, expiresAt | idx expiresAt |
| **AuditEvent** | organizationId, actorUserId, source manual/pimon, action, entityType, entityId, metadata | idx (org, createdAt) |
| **Conversation** | organizationId, kind `TEAM\|DIRECT\|GROUP`, teamId?, directKey?, title?, lastMessageAt/Preview/AuthorId | teamId unique · unique (org, directKey) · idx (org, lastMessageAt) |
| **ConversationMember** | conversationId, userId, lastReadAt, leftAt | unique (conv, user) · idx userId |
| **Message** | organizationId, conversationId, authorId, body, replyToId, editedAt, deletedAt (soft) | idx (conv, createdAt) · idx (org, createdAt) |
| **MessageAttachment** | organizationId, conversationId, messageId? (null = pending), uploadedById, fileName, mimeType (from bytes), sizeBytes, storageKey | storageKey unique · idx (org, conv, createdAt) · idx messageId |
| **MessageReaction** | messageId, userId, emoji | unique (message, user, emoji) |
| **CalendarEntry** | organizationId, createdById, kind `MEETING\|BUSY`, title, notes, location, allDay, startAt, endAt, startDate/endDate (floating, all-day) | idx (org, startAt) · idx (org, createdBy, startAt) |
| **CalendarEntryAttendee** | organizationId, entryId, userId | unique (entry, user) · idx (org, user) |
| **ApprovalRequest** | organizationId, requesterId, conversationId, action, payload (exact), payloadHash, summary, details[], status `PENDING\|EXECUTING\|APPROVED\|REJECTED\|EXPIRED\|FAILED`, expiresAt, decidedAt, resultEntityId, resultText | idx (org, requester, conv) · idx (org, status, expiresAt) |
| **ai_conversations** | organization_id, user_id, title, status, state jsonb | idx (org, user, updated_at) |
| **ai_messages** | conversation_id, role, content, tool_calls jsonb, tool_call_id, name, model, tokens_used | idx (conversation, created_at) |

Cascade: deleting an Organization deletes everything it owns; deleting a User removes their
memberships, sessions, accounts, entries they created.

### 7.3 Tables (planned)

| Table | Phase | Purpose / key columns |
|---|---|---|
| **Meeting** | P3 | organizerId, title, agenda, startsAt, endsAt, timezone, status `SCHEDULED\|LIVE\|ENDED\|CANCELLED`, provider, providerEventId, roomName unique, idempotencyKey unique · idx (org, startsAt) |
| **MeetingAttendee** | P3 | meetingId, userId?, email, name, kind `MEMBER\|GUEST`, rsvp · unique (meeting, email) |
| **MeetingGuestToken** | P5 | meetingId, attendeeId, tokenHash unique, expiresAt |
| **MeetingDocument** | P4 | meetingId, uploadedById, fileName, mimeType, sizeBytes, storageKey, visibility `TEAM_ONLY\|ALL_ATTENDEES`, status uploaded/indexing/ready/failed, failureReason, deleteAfter · idx (org, meeting) |
| **DocumentChunk** | P4 | documentId, ordinal, page, content, `tsv tsvector` (GIN), `embedding vector(N)` (HNSW) |
| **MeetingMessage** | P5 | meetingId, authorKind member/guest/pimon, authorId, visibility shared/private, privateToId, replyToId, content, status, sources jsonb · idx (meeting, createdAt) |
| **MeetingRecap** | P5–6 | meetingId unique, summary, decisions jsonb, status draft/confirmed, generatedFrom |
| **ActionItem** | P6 | meetingId, title, ownerId, dueDate, doneAt · idx (org, ownerId, doneAt) |
| **Recording** | P5 | meetingId, storageKey, durationSec, chapters jsonb |
| **Subscription** | P7 | organizationId unique, plan, seats, status, periodEnd, provider ids |
| **UsageCounter** | P7 | organizationId, metric (pimon_requests…), period (YYYY-MM), count · unique (org, metric, period) |
| **Notification** | P4 | userId, kind, payload, readAt · idx (user, readAt) |

---

## 8. Database operations and maintenance

### 8.1 Migrations

- Local: `cd api && npx prisma migrate dev --name <what>` → commit the folder in
  `prisma/migrations/`.
- Deploy: the api container runs `prisma migrate deploy` then `prisma generate` on start
  (`docker-entrypoint.sh`). Restarting the api applies new migrations.
- Rules: additive first (add column nullable → backfill → make required in a later migration);
  never edit an applied migration; no `db push`; destructive changes only with a backup taken.
- pgvector (P4): migration `CREATE EXTENSION IF NOT EXISTS vector;` and switch the image to
  `pgvector/pgvector:pg15`.

### 8.2 Cleanup jobs ✅ (Phase 3a)

`api/src/jobs/maintenance.ts` (the rules, idempotent, unit-tested) and `jobs/scheduler.ts`
(BullMQ job schedulers on the `maintenance` queue with fixed ids, so every instance can
register them and each tick runs once; without `REDIS_URL`, in-process timers). `RUN_JOBS=false`
turns an instance's worker off. Failures retry 3× with backoff and stay in the failed set.

| Job | Rule | Schedule |
|---|---|---|
| Expire approvals ✅ | `PENDING` and `expiresAt < now` → `EXPIRED` (reads also show it lazily) | every minute |
| Idempotency keys ✅ | delete `expiresAt < now` | hourly |
| Sessions ✅ | delete `expiresAt < now` | daily |
| Invitations ✅ | delete accepted/revoked/expired older than 30 days | daily |
| Orphan attachments ✅ | `messageId IS NULL` and older than 24 h → delete row (guarded) then file | hourly |
| Stuck approvals ✅ | `EXECUTING` older than 5 min → `FAILED` + alert | every 5 min |
| Calendar tokens — | not needed: tokens refresh on use, locked across instances (`lock:token:*`); add a job only when something reads calendars outside a request | — |
| Retention (P4+) | documents past `deleteAfter`; recordings per plan | daily |

### 8.3 Growth and indexes

- Biggest tables over time: `Message`, `ai_messages`, `AuditEvent`, `DocumentChunk`.
- `AuditEvent`: keep 365 days online, then archive (export to cold storage) — partition by month
  when > 10 M rows.
- `ai_messages`: `MAX_HISTORY_MESSAGES` bounds what is sent to the model; old conversations are
  kept until the user deletes them (retention option per plan).
- Every list query is paginated by `(createdAt, id)` cursor, never OFFSET.
- Review slow queries with `pg_stat_statements` monthly; add indexes that start with
  `organizationId`.

### 8.4 Backups and recovery

| What | How | Keep |
|---|---|---|
| Nightly logical backup | `pg_dump -Fc` of `skedula` → encrypted → off-box storage | 14 daily, 8 weekly |
| Point-in-time (production) | WAL archiving (managed Postgres or `wal-g`) | 7 days |
| Files | storage bucket versioning / nightly sync | 30 days |
| Restore drill | restore the latest dump to a scratch DB and run e2e | monthly |

Targets: RPO ≤ 24 h now (≤ 5 min with WAL), RTO ≤ 2 h.

### 8.5 Connections

Prisma pool (api) + asyncpg pool (ai-service) share one Postgres. Keep `connection_limit` per
instance × instances < `max_connections`; add PgBouncer (transaction mode) before running more
than 2 api instances.

---

## 9. Redis: cache, queues, realtime, limits

**Built in Phase 3a.** `api/src/lib/redis.ts` owns the connections. `REDIS_URL` set → shared
state across instances; unset → single-instance mode with everything in process memory (the
offline tests run this way). Redis is **required** with 2+ api instances. Proven by
`e2e/scale.mjs` (two instances, 15 checks).

| Use | Key pattern | TTL | Replaces |
|---|---|---|---|
| Socket.IO adapter (pub/sub across instances) ✅ | `socket.io#*` | — | single-process `io` |
| Presence ✅ | none — read from the sockets via `fetchSockets()` over the adapter (no counters to drift when an instance dies) | — | in-memory `Map` in `socket.ts` |
| Rate limits ✅ | `rl:{limiter}:{userId}` (via `rate-limit-redis`) | window | memory store |
| Job queues (BullMQ) ✅ `maintenance` | `bull:{queue}:*` | per job | — (new) |
| Free/busy cache | `fb:{accountId}:{from}:{to}` | 60 s | repeated provider calls |
| Provider token refresh lock ✅ | `lock:token:{accountId}` | 30 s | single-flight in memory (kept for one process) |
| Usage counters (P7) | `usage:{org}:{metric}:{YYYY-MM}` | 40 days, flushed to Postgres hourly | — |
| Meeting question queue (P5) | `mq:{meetingId}` | meeting life | per-meeting LLM concurrency |

**Queues (BullMQ):** `maintenance` (§8.2 jobs), `email` (invites, recaps), `index-documents`
(calls ai-service), `calendar-sync` (book/reschedule/cancel with retries + idempotency),
`recaps` (after a meeting ends). Each job is idempotent and retried with backoff; failures land
in a dead-letter list surfaced on an admin page.

**Never in Redis:** sessions (stay in Postgres, hashed), approvals, anything that must survive a
Redis flush. Redis is a cache/queue — losing it loses no business data.

**Ops:** Redis 7, `appendonly yes`, `maxmemory-policy noeviction` for queues (separate logical DB
or instance from cache, which uses `allkeys-lru`), password + private network only. The compose
files set `REDIS_URL` for the api; staging/production require `REDIS_PASSWORD` and never publish
the port. If Redis is briefly down, rate limits fail open (`passOnStoreError`) and the token
lock is skipped; nothing user-facing breaks.

---

## 10. API catalogue (end to end)

Base: `/api/app`. Auth: **U** = `authenticateUser` (session cookie or internal key + acting user;
membership re-checked), **I** = `authenticateIdentity` (session, no workspace needed), **P** =
public. All writes need CSRF (cookie + `X-XSRF-TOKEN`) except internal-key calls. Full
request/response detail: [09_API_REFERENCE.md](09_API_REFERENCE.md) and Swagger UI at `/api-docs` (only when `ENABLE_API_DOCS=true`, behind basic auth).

### 10.1 Built ✅

| Area | Method & path | Auth | Purpose |
|---|---|---|---|
| Auth | `GET /auth/config` | P | providers enabled |
| | `POST /auth/register`, `POST /auth/login` | P (dev only) | password sign-up/in behind `ALLOW_PASSWORD_LOGIN` |
| | `POST /auth/refresh`, `POST /auth/logout` | P / cookie | rotate refresh token; sign out |
| | `GET /auth/me` | I | user, current workspace, role, workspaces |
| | `POST /auth/switch-organization` | I | switch workspace |
| | `GET /auth/google[/callback]`, `GET /auth/microsoft[/callback]` | P | OAuth PKCE sign-in + calendar consent |
| Workspace | `POST /organizations` | I | create workspace (domain lock) |
| | `GET /organization`, `PATCH /organization` | U (admin for PATCH) | read/update workspace |
| Invites | `POST /invitations`, `GET /invitations`, `DELETE /invitations/:id` | U admin | email invite or 7-day link; list; revoke |
| | `GET /invitations/preview/:token`, `POST /invitations/accept` | P / I | preview, accept |
| Members | `GET /members?q=&withTeams=true`, `PATCH /members/:userId` | U (admin for PATCH) | list with calendar status (and each person's teams when asked); role/deactivate |
| Profile | `PATCH /profile` | U | name, timezone |
| Teams | `GET /teams[?mine]`, `POST /teams`, `GET/PATCH/DELETE /teams/:id` | U (`canManageTeam` to change) | teams |
| | `POST /teams/:id/members`, `PATCH/DELETE /teams/:id/members/:userId` | U | add/role/remove (self = leave) |
| Chat | `GET /chat/conversations`, `POST /chat/conversations/direct`, `POST …/group` | U | list, open DM, create group |
| | `GET/PATCH /chat/conversations/:id`, `POST …/members`, `POST …/leave` | U member | details, rename, add, leave |
| | `GET/POST /chat/conversations/:id/messages`, `POST …/read`, `GET …/files` | U member | messages, read state, files |
| | `POST /chat/conversations/:id/attachments`, `GET /chat/attachments/:id` | U member | upload (bytes-checked), download (re-checked) |
| | `PATCH/DELETE /chat/messages/:id`, `POST /chat/messages/:id/reactions` | U author/member | edit, delete, react |
| Calendar | `GET /calendar/me`, `PUT /calendar/working-hours` | U | connection, hours, timezone |
| | `GET /calendar/events?from&to` | U self only | own events + Skedula entries |
| | `POST /calendar/availability`, `POST /calendar/slots` | U | colleagues' busy times; ranked slots |
| | `POST /calendar/entries`, `PUT/DELETE /calendar/entries/:id` | U creator | Skedula meeting / busy time |
| People | `GET /people/resolve?names=` | U | names → members (Pimon) |
| Pimon | `GET/POST /ai/conversations`, `GET /ai/conversations/:id/messages`, `PATCH/DELETE /ai/conversations/:id` | U owner | Pimon history |
| | `POST /ai/chat`, `POST /ai/chat/stream` | U (Pimon limiter) | one turn (JSON / SSE) |
| Approvals | `POST /approvals`, `GET /approvals?conversationId=` | U | propose (Pimon), list |
| | `POST /approvals/:id/approve`, `POST /approvals/:id/reject` | U, **never internal key** | confirm (runs once) / cancel |

ai-service (internal key + actor only): `GET /health`, `/health/ready`, `/internal/ping`,
`POST/GET /internal/conversations`, `GET /internal/conversations/{id}/messages`,
`PATCH/DELETE /internal/conversations/{id}`, `POST /internal/conversations/{id}/generate[/stream]`.

### 10.2 Planned 🔜

| Phase | Method & path | Purpose |
|---|---|---|
| P3 | `GET /meetings?from&to&tab=upcoming\|past&q=` | list + search |
| P3 | `POST /meetings` (Idempotency-Key; from Pimon only via approval) | book: provider event + invites + room |
| P3 | `GET/PATCH/DELETE /meetings/:id` | details, reschedule, cancel (notify) |
| P3 | approval actions `meeting.create`, `meeting.update`, `meeting.cancel` | Pimon booking |
| P4 | `POST/GET /meetings/:id/documents`, `PATCH/DELETE …/:docId`, `GET …/:docId/file` | attach, list, visibility, download |
| P4 | `GET /documents?q&meeting&type&visibility&status` | library |
| P4 | ai-service `POST /internal/documents/{id}/index`; api `POST /internal-index/documents/{id}/chunks` | indexing |
| P5 | `POST /meetings/:id/documents/search` | hybrid search over allowed docs |
| P5 | `POST /meetings/:id/room-token`, `GET /meetings/:id/messages` | LiveKit token, meeting chat |
| P5 | `GET /guest/:token`, `POST /guest/:token/join` | guest join |
| P5–6 | `GET /meetings/:id/recap`, `POST …/recap/confirm`, `PATCH /action-items/:id` | recap, action items |
| P6 | `GET/PATCH /settings/{profile,workspace,pimon,security}` | settings |
| P7 | `GET /billing`, `POST /billing/checkout`, `GET /billing/invoices`, `POST /billing/webhook` (provider-signed) | plans and payments |

---

## 11. Realtime events

Socket.IO on the api process, one connection per signed-in workspace (cookie auth); rooms per
user `{org}:{user}`. Recipients are computed at send time from current membership.

| Event | When | Payload |
|---|---|---|
| `message:new`, `message:updated`, `reaction:updated` | chat writes | message / reactions |
| `conversation:read`, `conversation:changed` | read state, membership | ids |
| `typing` | client → server (only non-data event accepted) | conversationId |
| `presence:snapshot`, `presence:update` | online status | user ids |
| `calendar:changed` | a Skedula meeting you're on changed | `{action, entryId, title, by}` |
| 🔜 `/meetings` namespace: `room:join`, `room:presence`, `chat:send`, `chat:message`, `pimon:queued/status/delta/done/error` | meeting room (P5) | see [07](07_MEETING_ROOM_AND_CHAT.md#realtime-events) |

---

## 12. Security

### 12.1 Principles

Least privilege · every request re-checked · Pimon is just another caller as the same user ·
model output is untrusted · nothing changes without a human Confirm · secrets never in code.

### 12.2 Authentication flow

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as api
  participant G as Google/Microsoft
  B->>A: GET /auth/google
  A-->>B: 302 to provider (PKCE challenge, signed state cookie)
  B->>G: consent (sign-in + calendar scopes)
  G-->>B: 302 /auth/google/callback?code&state
  B->>A: callback (state cookie checked)
  A->>G: code + PKCE verifier → tokens
  A->>A: upsert User, ConnectedAccount (tokens AES-256-GCM)
  A-->>B: access JWT (15 min) + refresh (30 days, sha256 stored) as httpOnly cookies + XSRF cookie
  B->>A: later: POST /auth/refresh → rotated refresh, new access
```

Cookies: httpOnly, Secure and `SameSite=None` in production (`Lax` in dev). Login never reveals
whether an email exists. Password login only in development.

### 12.3 Authorization on every request

1. **CSRF** double-submit (`XSRF-TOKEN` cookie = `X-XSRF-TOKEN` header) on writes.
2. **Identity**: access JWT (browser) **or** internal key (constant-time compare) + `X-User-Id`
   / `X-Organization-Id` (ai-service).
3. **Membership re-check** for that pair, every time (`authenticateUser`).
4. **Role** gates (`requireRole`), **team** gates (`canManageTeam`), **resource** gates
   (conversation member, entry creator, approval requester).
5. **Tenant scoping**: every query filters by `organizationId`; a foreign id is **404**.

### 12.4 Pimon-specific

| Risk | Control |
|---|---|
| Model invents people/facts | forced first-round lookup; "never name a person no tool returned" |
| Model claims it did something | approvals + reply gate + honest fallback |
| Prompt injection via event titles/chat/docs | tool results marked as data; titles from invites flagged; CHANGE needs human Confirm; tools are narrow |
| Pimon approves its own change | `/approvals/:id/approve` returns 403 for the internal key |
| Tampered approval | payload hash re-checked; re-validation at confirm |
| Runaway cost | per-user Pimon limiter, `MAX_TOOL_ROUNDS`, token caps |

### 12.5 Data protection

| Data | Protection |
|---|---|
| Provider tokens | AES-256-GCM (`encryptSecret`), key from env; never logged |
| Refresh tokens, invite tokens, guest tokens | only sha256 stored |
| Passwords (dev) | bcrypt |
| Files | server-generated keys, type from bytes (allow-list, never SVG/HTML), served only by authenticated routes that re-check access |
| Colleagues' calendars | busy times only; own titles only to self |

### 12.6 Threat model (STRIDE, short)

| Threat | Example | Mitigation |
|---|---|---|
| Spoofing | forged ai-service call | internal key (constant time) + membership re-check |
| Tampering | edited approval payload | hash + re-validate |
| Repudiation | "Pimon did it" | `AuditEvent` with source |
| Information disclosure | reading another org's file by id | 404 + access re-check on download |
| Denial of service | LLM spam | per-user limiters (§12.8), Redis limits at scale |
| Elevation | admin removing owner | role rules, last-owner guard |

### 12.7 Secrets

`api/.env`, `ai-service/.env` (never committed; `.env.example` lists keys). Production: secrets
from the host's secret store; rotate `INTERNAL_SERVICE_KEY`, `JWT_SECRET`, encryption key
(re-encrypt tokens on rotation), provider secrets, LLM keys.

### 12.8 Rate limits (per user)

| Limiter | Limit |
|---|---|
| Pimon chat | 60 / 10 min (`PIMON_CHAT_RATE_LIMIT_MAX`) |
| Auth | 20 / 15 min |
| Chat messages | 120 / min |
| Chat uploads | 60 / 10 min |
| Calendar (availability, slots, events, entries, approvals) | 120 / 10 min |

---

## 13. End-to-end workflows

Full narrative flows: [02_USER_FLOWS.md](02_USER_FLOWS.md). The ten-step journey:

| # | Step | Status |
|---|---|---|
| 1 | Sign in with Google/Microsoft (calendar consent) | ✅ |
| 2 | Create workspace (domain locked) | ✅ |
| 3 | Invite the team | ✅ |
| 4 | Make teams (each gets a channel) | ✅ |
| 5 | Connect calendar, set working hours | ✅ |
| 6 | Ask Pimon ("30 min with Suraj and Raj tomorrow") | ✅ |
| 7 | Confirm & book (approval → provider event, invites) | 🟡 approvals ✅, booking P3 |
| 8 | Attach documents | 🔜 P4 |
| 9 | Meet in the room | 🔜 P5 |
| 10 | After the meeting: recap, decisions, action items | 🔜 P5–6 |

### 13.1 Booking a meeting with Pimon (target, P3)

```mermaid
sequenceDiagram
  participant U as Organiser
  participant W as web
  participant A as api
  participant P as Pimon (ai-service)
  participant C as Google/MS
  U->>W: "30 min with Suraj & Raj tomorrow"
  W->>A: POST /ai/chat/stream
  A->>P: /internal/.../generate/stream (+ user id)
  P->>A: find_people(Suraj, Raj)
  P->>A: find_meeting_slots(30 min, tomorrow)
  A->>C: getBusy for each person
  A-->>P: ranked slots (code)
  P-->>W: slots; user picks one
  P->>A: book_meeting → POST /approvals (exact payload)
  A-->>W: approval_required card
  U->>W: Confirm
  W->>A: POST /approvals/:id/approve (own session)
  A->>C: re-check busy, createEvent (idempotency key), invites
  A-->>W: "Booked" + realtime to attendees
```

### 13.2 Approval lifecycle

`PENDING` → (Confirm) `EXECUTING` → `APPROVED` with `resultText` · `PENDING` → `REJECTED` ·
`PENDING` past 15 min → `EXPIRED` · re-validation or execution fails → `FAILED`. Nothing changes
except on `APPROVED`. A second Confirm returns the same outcome.

### 13.3 A meeting's life

One `Meeting` record carries everything: **before** (booked after approval, invites, documents
attached and indexed, Pimon briefs you), **during** (LiveKit room, shared chat, private Pimon
answers from docs, transcript), **after** (recap with decisions and action items, recording,
searchable history). Screens 12 → 11 → 13 show the same record at different moments.

---

## 14. Testing and quality

| Layer | Tool | Where | Count (2026-11-20) |
|---|---|---|---|
| API unit/route | jest + supertest, Prisma mock | `api/tests/` | 174 |
| ai-service | pytest (async), scripted LLM, mock transport | `ai-service/tests/` | 67 |
| Web | lint (oxlint) + `tsc -b` + build | `web/` | — |
| End to end | real stack + real model | `e2e/` `api.mjs`, `pimon.mjs`, `ui.cjs` (Playwright), `chat.mjs`, `calendar.mjs` | 67 · 6×N · 44 · 47 · 38 |

Rules: every new endpoint gets jest tests + Swagger; every new flow gets e2e checks; measured
model failures get a code guard + a test, not just a prompt line. Run:
`cd e2e && npm run cleanup && npm run all` with the stack up. CI runs the same gates.

---

## 15. Environments, deployment and operations

| Env | How | Data |
|---|---|---|
| Local native | `npm run dev` (api, web), `uv run main.py` (ai-service), Postgres 5432 | dev |
| Local docker | `docker compose -f docker-compose.local.yml up` (api bind-mounted, ai-service built: **rebuild after Python changes**), Postgres 5434 (override with `POSTGRES_HOST_PORT`), Redis 6380; `--profile scale` adds `api-2` on 4054 | dev |
| Staging / production | `docker-compose.staging.yml` / `production.yml` behind nginx, TLS; AWS box (4 GB) to start | real |

Scaling path: 1 box (now) → add Redis + PgBouncer → 2+ api instances behind nginx (sticky not
needed for WebSocket; the web client's long-polling fallback needs `ip_hash`/sticky sessions in
nginx) → managed Postgres with PITR → object storage for files → LiveKit
Cloud.

Observability: structured logs with request ids across api ↔ ai-service (`X-Request-ID`);
health endpoints; add metrics (request rate/latency, Pimon turns, LLM errors/rate limits,
queue depth) and alerts on: 5xx rate, LLM failure rate, stuck approvals, failed jobs, disk.

Real-world blockers (owner): Google OAuth client (+ test users), Microsoft app registration,
LiveKit project, transactional email provider, production domain.

---

## 16. Build plan from here

Each phase is a complete, tested vertical slice (CLAUDE.md process rules). Order:

| Phase | Deliver | Acceptance |
|---|---|---|
| **3a Foundations** ✅ | Redis (compose + `REDIS_URL`), BullMQ `maintenance` queue with §8.2 jobs, Redis rate-limit store + socket adapter + presence; restart ai-service on the new model and re-run e2e | jobs run and are idempotent; e2e green; 2 api instances share sockets |
| **3b Booking** | `Meeting`, `MeetingAttendee`; `POST/GET/PATCH/DELETE /meetings`; provider `createEvent/updateEvent/deleteEvent` (Google, Microsoft) with idempotency; approval actions `meeting.create/update/cancel`; Pimon `book_meeting`, `reschedule_meeting`, `cancel_meeting`; invite emails via `email` queue | "Book 30 min with X tomorrow at 4" → card → Confirm → event in both calendars, invite sent, never double-booked |
| **4 Meetings & documents** | Meetings page (upcoming/past, search, KPIs), documents upload/list/library, pgvector, indexing pipeline, notifications | upload PDF → Ready for Pimon; visibility enforced in list and search |
| **5 Room** | LiveKit tokens, room page, meeting chat (shared/private), Pimon in the meeting with sources, guests, recording, recap draft | two members + one guest; guest never sees Team-only docs |
| **6 After & settings** | recap confirm, action items, Pimon across past meetings, Settings pages | recap with owners; settings saved and enforced |
| **7 SaaS** | plans, usage metering (Redis → Postgres), billing provider, pricing page, plan limits | limits enforced with clear upgrade path; webhooks verified |

Before each phase: update the relevant numbered doc and this blueprint's status columns in the
same change.

---

## 17. Open decisions

| ID | Question | Options | Recommendation |
|---|---|---|---|
| D-1 | Product name: the design and GitHub repo say **Schedula**; code, docs, domain plans say **Skedula** | rename display name / keep | pick one before P7 (pricing, emails, domain); code identifiers can stay |
| D-2 ✅ | Design system | **Decided: PDF layouts (D29) in the PDF's Glass look (D30); Pimon character (D31)** | — |
| D-3 ✅ | LLM provider resilience | **Decided (D32): fallback model with cooldown.** A paid key is still worth it before launch (free-tier 429s) | — |
| D-4 | Embedding model + vector size (P4) | NVIDIA NIM embeddings / OpenAI / local | choose with pgvector dimension before the first migration |
| D-5 | LiveKit Cloud vs self-hosted (P5) | cloud (fast) / self-host on AWS | cloud first |
| D-6 | Plan prices | — | owner sets |
| D-7 | Billing provider | Razorpay / Stripe | Razorpay for INR |
| D-8 | Email provider (P3) | SES / Resend / Postmark | one with good deliverability + webhooks |
