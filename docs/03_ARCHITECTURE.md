# 03 · Architecture

## Services

```
                    ┌────────────────────────── Browser ───────────────────────────┐
                    │  web/ (React + Vite)                                         │
                    │   pages · Pimon chat · meeting room (LiveKit client)         │
                    └──────┬───────────────────────┬──────────────────────┬────────┘
             HTTPS + cookie│        WebSocket      │ WebRTC media          │
                           ▼        (Socket.IO)    ▼                       ▼
┌──────────────────────────────────────────────┐            ┌────────────────────────┐
│ api/  (Express + Prisma)                     │            │ LiveKit (video SFU)     │
│  auth · workspaces · teams · meetings        │──tokens───▶│ cloud or self-hosted    │
│  calendar adapters · documents · approvals   │            └────────────────────────┘
│  realtime gateway · audit                    │
└───────┬───────────────────┬──────────────────┘
        │ internal key +    │ OAuth / REST
        │ acting user       ▼
        ▼             Google Calendar API · Microsoft Graph
┌──────────────────────────────┐
│ ai-service/ (FastAPI)        │──── LLM: NVIDIA NIM (Nemotron)
│  Pimon agent · tools         │
│  document indexing & search  │
└──────────────┬───────────────┘
               ▼
         PostgreSQL (+ pgvector)  ◀── api owns the schema (Prisma migrations)
         File storage (local disk → S3-compatible later)
```

| Service | Owns | Status |
|---|---|---|
| **web** | Everything the user sees. Talks only to `api` (plus LiveKit for media) | Built (auth, Home, Teams, Pimon chat, landing) |
| **api** | Identity, workspaces, teams, meetings, calendar adapters, documents, approvals, realtime, audit. **All business data and the DB schema** | Built: auth, teams, Pimon proxy. Rest planned |
| **ai-service** | Pimon: agent loop, prompts, tools, document indexing and retrieval | Built: agent, team tools. Rest planned |
| **LiveKit** | Video and audio transport for meetings | Planned |
| **PostgreSQL** | All data. `pgvector` for document search | Built (pgvector planned) |

## How the services talk

| From → To | How | Identity |
|---|---|---|
| web → api | HTTPS `/api/app/*`, cookie JWT + CSRF double-submit | The signed-in user |
| web → api (realtime) | Socket.IO, cookie-authenticated (guests use a guest token) | User or guest |
| api → ai-service | `/internal/*` with `X-Internal-Service-Key` | `X-User-Id`, `X-Organization-Id` (always from the session) |
| ai-service → api | `BusinessClient` → `/api/app/*`, same key | The same acting user, so the API re-checks every permission |
| api → Google / Microsoft | Provider REST APIs with the **user's own** OAuth token | The connected account |
| web → LiveKit | WebRTC with a short-lived room token minted by `api` | User or guest |

**The rule that matters most:** Pimon has no data of its own and no shortcut around permissions.
Every read or write goes through the API as the person who asked. A guest's question can only reach
what a guest may see. Full contract: [ai-service/docs/02_SERVICE_COMMUNICATION.md](../ai-service/docs/02_SERVICE_COMMUNICATION.md).

## Key request paths

**Pimon chat (built):**
browser → `POST /api/app/ai/chat/stream` → api → `POST /internal/conversations/{id}/generate/stream` → agent loop → tools call `/api/app/*` → SSE frames back through the api to the browser.

**Booking a meeting (planned):**
Pimon `create_meeting` (needs approval) → api creates an `approval_request` → the confirmation card
appears in chat → the user confirms → api re-checks availability → calendar adapter creates the event
with an idempotency key → api saves the `meeting` → Pimon reports the confirmed result.

**Question in the meeting (planned):**
browser → Socket.IO `chat:send` with `@Pimon` → api checks the queue limits → api calls ai-service
with the asker's identity and the meeting's **allowed document ids** → ai-service streams the answer →
api broadcasts it to the room (shared) or to the asker only (private).

## Calendar adapters (planned)

One interface in `api/src/services/calendar/`, one implementation per provider:

```ts
interface CalendarProvider {
  getBusy(account, rangeStart, rangeEnd): Promise<BusyInterval[]>
  createEvent(account, event, idempotencyKey): Promise<ProviderEvent>
  updateEvent(account, providerEventId, changes): Promise<ProviderEvent>
  cancelEvent(account, providerEventId): Promise<void>
}
```

`GoogleCalendarProvider` and `MicrosoftCalendarProvider` implement it. Scheduling code never knows
which provider it is talking to.

## Realtime (planned)

- A Socket.IO server is mounted on the same Express process. There is one **room per meeting**.
- Events and their payloads are listed in [07](07_MEETING_ROOM_AND_CHAT.md#realtime-events).
- Pimon's streamed answers are relayed from ai-service SSE into the room.
- Several api processes share rooms through the Socket.IO Redis adapter (`REDIS_URL`, built in
  Phase 3a). Without `REDIS_URL` the api runs single-instance with everything in memory.
- Redis also holds the shared rate-limit counters, the BullMQ `maintenance` queue and short locks
  (calendar token refresh). It holds no business data. See [00 §9](00_BLUEPRINT.md#9-redis-cache-queues-realtime-limits).

## Storage

- **Database:** PostgreSQL 15+, with the `pgvector` extension for document embeddings.
- **Files:** local disk under `api/uploads/` in development. Production uses S3-compatible storage
  behind a `StorageService`, so the switch is a configuration change. Files are only served through
  an authenticated route that checks meeting access. There are no public URLs.

## Tech stack

| Area | Choice |
|---|---|
| Web | React 19, Vite, TypeScript, Tailwind 4, shadcn/ui (Base UI), Framer Motion (`motion`), three.js + React Three Fiber, Socket.IO client. "Desk" theme, light + dark (D26) |
| API | Node 20, Express 5, TypeScript, Prisma 5, zod, Socket.IO (planned) |
| AI | Python 3.13, FastAPI, asyncpg, httpx, OpenAI SDK against NVIDIA NIM (Nemotron); embedding model chosen in Phase 4 |
| Video | LiveKit (Cloud to start, self-host later if cost requires) |
| DB | PostgreSQL + pgvector |
| Ops | Docker Compose (local / staging / production), nginx, GitHub Actions |

## Ports

| Service | Local | In Docker |
|---|---|---|
| api | 4050 | 5010 |
| web | 4051 | 4051 (dev) / 80 (prod) |
| ai-service | 4053 | 8000 |
| postgres | 5432 native, or 5434 for the compose container | 5432 |
