# Service communication

## Identity on every hop

| Hop | Credential | Acting identity |
|---|---|---|
| web → api | `skedula_access_token` cookie (JWT: `sub` user, `org` organization) + CSRF double-submit (`XSRF-TOKEN` cookie ↔ `X-XSRF-TOKEN` header) | from the JWT |
| api → ai-service | `X-Internal-Service-Key` | `X-User-Id`, `X-Organization-Id`, always from `req.user` |
| ai-service → api | `X-Internal-Service-Key` (CSRF-exempt) | the same `X-User-Id` / `X-Organization-Id` |

The API's `authenticateUser` treats both channels the same way after the credential check: it
loads the membership for (organization, user) and refuses inactive users, memberships or
organizations. **The internal key never widens access.**

## API → ai-service endpoints

All of them require the key + both identity headers. No user or organization id appears in a
path, query or body.

| Method | Path | Body |
|---|---|---|
| POST | `/internal/conversations` | `{ title? }` |
| GET | `/internal/conversations` | |
| GET | `/internal/conversations/{id}/messages` | |
| POST | `/internal/conversations/{id}/generate` | `{ content }` → `{ user_message, assistant_message }` |
| POST | `/internal/conversations/{id}/generate/stream` | `{ content }` → SSE |
| GET | `/internal/ping` | key check only |

Another user's conversation id returns **404**.

## Stream frames

`data: {json}\n\n`, in order:

| type | fields | from |
|---|---|---|
| `conversation_id` | `conversationId` | API (first frame) |
| `user_message` | `message` | ai-service |
| `content` | `delta` | ai-service, repeated |
| `tool_start` / `tool_end` | `name`, `label` | ai-service |
| `reset` | | ai-service: drop streamed text, the model went on to call tools |
| `done` | `message` (saved reply) | ai-service, once |
| `error` | `message` | ai-service, only on failure |

## ai-service → API (BusinessClient)

- Base URL: `API_GATEWAY_URL` + `/api/app`.
- Writes (`POST/PUT/PATCH/DELETE`) carry `X-Idempotency-Key = sha256(conversation, turn, method,
  endpoint, body)`. The API stores the first response for 10 minutes and replays it for the same
  key. The same key with a different body gets a 409.
- A 4xx/5xx raises `BusinessApiError` carrying the API's own `message`, which the model sees and
  explains.
- `X-Request-ID` is forwarded, so one turn can be traced across both services' logs.

## Secrets

`INTERNAL_SERVICE_KEY` has the same value in `api/.env` and `ai-service/.env`, and is at least 32
random characters. It must never reach the browser or the logs.
