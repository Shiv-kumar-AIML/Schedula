# 13 · Local development

## Prerequisites

- Node 20+, npm
- Python 3.13 with [uv](https://docs.astral.sh/uv/)
- PostgreSQL 15+ (native, or the compose container)
- Docker (optional, for the full stack)

## First run

```bash
# 1. Environment files (examples are committed; real .env files are git-ignored)
cp api/.env.example api/.env
cp ai-service/.env.example ai-service/.env
cp web/.env.example web/.env
#    INTERNAL_SERVICE_KEY must be identical in api/.env and ai-service/.env

# 2. Database
cd api && npm install && npx prisma migrate deploy && cd ..

# 3. Run the three services (three terminals)
cd api && npm run dev                          # http://localhost:4050  (API docs: /api-docs)
cd ai-service && uv sync && uv run main.py   # http://localhost:4053  (/docs)
cd web && npm install && npm run dev           # http://localhost:4051
```

Or everything in Docker: `docker compose -f docker-compose.local.yml up -d --build`.

## Environment variables

### `api/.env`

| Variable | Purpose | Status |
|---|---|---|
| `PORT` | 4050 | ✅ |
| `NODE_ENV` | development / production | ✅ |
| `ALLOWED_ORIGINS` | Web origins allowed with cookies | ✅ |
| `DATABASE_URL` | PostgreSQL | ✅ |
| `POSTGRES_USER`, `POSTGRES_PASSWORD` | Only for the compose Postgres container | ✅ |
| `JWT_SECRET` | Signs access tokens | ✅ |
| `AI_SERVICE_URL`, `INTERNAL_SERVICE_KEY` | Reaching ai-service | ✅ |
| `ENABLE_API_DOCS`, `API_DOCS_USERNAME`, `API_DOCS_PASSWORD` | Swagger UI | ✅ |
| `PIMON_CHAT_RATE_LIMIT_*`, `AUTH_RATE_LIMIT_MAX` | Rate limits | ✅ |
| `PUBLIC_WEB_URL`, `PUBLIC_API_URL` | Invite links, OAuth redirect URIs, redirects after sign-in | ✅ |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google sign-in + calendar. Empty = the button is disabled | ✅ (values needed) |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_TENANT` | Microsoft sign-in + calendar (`common`) | ✅ (values needed) |
| `TOKEN_ENCRYPTION_KEY` | 32-byte key (base64) for provider tokens. **Never change it once accounts exist** | ✅ |
| `ALLOW_PASSWORD_LOGIN` | `true` = development email/password sign-in. Must be `false` in production | ✅ |
| `ALLOW_PERSONAL_EMAIL_WORKSPACES` | `true` = a Gmail/Outlook.com address may create an (unlocked) workspace. Development only; ignored in production | ✅ |
| `UPLOAD_DIR` | Where chat files are stored (default `api/uploads`, gitignored). Production uses the `api_uploads` volume | ✅ |
| `CHAT_MESSAGE_RATE_LIMIT_MAX`, `CHAT_UPLOAD_RATE_LIMIT_MAX` | Per-user chat limits (120/min, 60 per 10 min) | ✅ |
| `CONFLICT_RATE_LIMIT_MAX`, `CALL_RATE_LIMIT_MAX`, `PIMON_MENTION_RATE_LIMIT_MAX` | Per-user limits: conflict checks (300 per 10 min), calls (20 per 5 min), `@Pimon` in chat (30 per Pimon window) | ✅ |
| `STORAGE_DRIVER`, `S3_*` | Document storage | 🔜 P4 |
| `LIVEKIT_NODE_IP` (root `.env`, read by docker compose) | The address browsers send video to. Set it to this machine's LAN IP (`ip -4 route get 1.1.1.1` → `src`): **Firefox refuses 127.0.0.1 for WebRTC**, so with the default only Chrome can join. Update it when your IP changes, then `docker compose … up -d --no-deps livekit` | ✅ for Firefox |
| `EMBEDDING_MODEL`, `EMBEDDING_INPUT_TYPE` (ai-service) | Vector search for meeting documents (D44, `docs/08`). Unset = keyword search only, which always works | optional |
| `LIVEKIT_URL`, `LIVEKIT_HOST`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Video room (D42). Docker sets them for the local `livekit` container (`skedula_livekit_local`, ports 7880–7882); override the secret with `LIVEKIT_DEV_SECRET`. Unset = meetings without video | ✅ |

### `ai-service/.env`

| Variable | Purpose | Status |
|---|---|---|
| `ENVIRONMENT`, `HOST`, `PORT` | 4053 locally | ✅ |
| `API_GATEWAY_URL` | `http://localhost:4050` | ✅ |
| `DATABASE_URL` | Same DB as the api | ✅ |
| `INTERNAL_SERVICE_KEY` | Same value as the api | ✅ |
| `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_MODEL` | LLM (currently NVIDIA NIM, Nemotron) | ✅ |
| `LLM_ENABLE_THINKING`, `LLM_REASONING_BUDGET` | Reasoning mode for Nemotron-style models (`false` = fast) | ✅ |
| `MAX_HISTORY_MESSAGES`, `MAX_TOOL_ROUNDS` | Agent limits | ✅ |
| `EMBEDDING_MODEL` | Chosen in Phase 4 | 🔜 P4 |

### `web/.env`

| Variable | Purpose |
|---|---|
| `VITE_PORT` | 4051 |
| `VITE_API_URL` | `http://localhost:4050/api` |

## Checks before calling work done

| Service | Command |
|---|---|
| api | `npm run lint && npx tsc --noEmit && npm test` |
| ai-service | `uv run ruff check . && uv run ruff format --check . && uv run pytest` |
| web | `npm run lint && npm run build` |

CI (`.github/workflows/`) runs the same on every push.

## Database changes

Edit `api/prisma/schema.prisma`, then run `npx prisma migrate dev --name <change>`. Commit the
migration. **Never** run `prisma db push`.

## Testing OAuth locally

- Google: your account must be listed as a **test user** on the consent screen. Refresh tokens
  expire after 7 days in testing mode, so sign in again if the calendar shows as disconnected.
- Microsoft: a personal Outlook.com account works for development. Some work accounts need admin
  approval.
- The redirect URIs must match exactly, including the port (`localhost:4050`).
