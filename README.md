# Skedula

Team workspace where **Pimon**, the AI assistant, schedules meetings by checking everyone's
calendar (Google or Microsoft). Meetings happen in Skedula's own video room, and Pimon is there to
answer questions from the documents attached to the meeting.

**Start with [docs/](docs/README.md)**: scope, user flows, architecture, Pimon's tools, roadmap
and decisions.

## Repository layout

| Folder | What it is | Stack |
|---|---|---|
| [`api/`](api/) | API gateway. Owns auth, tenancy, every business module (teams, team chat…), the database schema and realtime push (Socket.IO). The only backend the web app talks to. | Node.js, Express 5, TypeScript, Prisma, PostgreSQL, Socket.IO |
| [`ai-service/`](ai-service/) | Pimon's brain: conversations, the agent loop, prompts and tools. Internal only. | Python 3.13, FastAPI, asyncpg, OpenAI |
| [`web/`](web/) | The app people use. | React 19, Vite, Tailwind 4, shadcn/ui (Base UI) |
| [`nginx/`](nginx/) | Reverse proxy for staging/production. | nginx |

## How the services talk

```
Browser ──cookie JWT + CSRF──▶ api ──X-Internal-Service-Key + X-User-Id + X-Organization-Id──▶ ai-service
                               ▲                                                                 │
                               └──────────── same key + same acting user (BusinessClient) ───────┘
                                              (every Pimon tool call goes back through the API)
```

- The **browser only calls `api`**. `api` authenticates the user and proxies Pimon requests to
  `ai-service` under `/internal/*`.
- **`ai-service` owns no business data.** Each tool Pimon runs calls the API's normal `/api/app/*`
  routes as the acting user. The API runs the same membership and role checks it runs for the
  web app, so Pimon can only do what that user can do.
- `ai-service` reads and writes only the `ai_conversations` and `ai_messages` tables. The API's
  Prisma migrations own the schema.

The full contract is in [ai-service/docs/02_SERVICE_COMMUNICATION.md](ai-service/docs/02_SERVICE_COMMUNICATION.md).

## Ports

| Service | Local (host) | In Docker |
|---|---|---|
| api | 4050 | 5010 |
| web | 4051 | 4051 (dev), 80 (prod image) |
| ai-service | 4053 | 8000 |
| postgres | 5434 | 5432 |

These differ from ai-tradesman's ports (305x), so both projects can run at the same time.

## Quick start (Docker)

```bash
cp api/.env.example api/.env
cp ai-service/.env.example ai-service/.env   # set OPENAI_API_KEY; INTERNAL_SERVICE_KEY must match api/.env
cp web/.env.example web/.env

docker compose -f docker-compose.local.yml up -d --build
```

Open http://localhost:4051 and create a workspace. API docs are at http://localhost:4050/api-docs
(basic auth from `api/.env`).

| File | Purpose |
|---|---|
| `docker-compose.local.yml` | Local development (api and web live-reload; ai-service needs `--build` after changes) |
| `docker-compose.staging.yml` | Staging: production images behind `nginx/default.conf` |
| `docker-compose.production.yml` | **Template** for production (`nginx/production.conf`); not wired to a domain yet |

## Running without Docker

```bash
# Postgres on 5434, then:
cd api && npm install && npx prisma migrate deploy && npm run dev
cd ai-service && uv sync && uv run main.py
cd web && npm install && npm run dev
```

## Tests

| Service | Command |
|---|---|
| api | `npm run lint && npx tsc --noEmit && npm test` |
| ai-service | `uv run ruff check . && uv run pytest` |
| web | `npm run lint && npm run build` |

CI runs the same commands (`.github/workflows/`).

End-to-end checks against the running stack (API flows, Pimon with the real model, every page on
desktop and phone, two API instances sharing Redis): [`e2e/`](e2e/README.md).

## Database changes

Change `api/prisma/schema.prisma`, then run `npx prisma migrate dev --name <change>`. Never use
`prisma db push`. The API container applies pending migrations on start (`prisma migrate deploy`).
