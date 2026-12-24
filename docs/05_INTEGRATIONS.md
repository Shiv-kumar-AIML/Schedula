# 05 · Integrations

All integrations use the provider's official OAuth and APIs. Tokens belong to the user who
connected them and are only used on that user's behalf.

---

## Google (sign-in + Google Calendar)

### What we ask for

| Scope | Why | Google's classification |
|---|---|---|
| `openid`, `email`, `profile` | Sign-in | Non-sensitive |
| `https://www.googleapis.com/auth/calendar.freebusy` | Read the user's availability | Sensitive |
| `https://www.googleapis.com/auth/calendar.events` | Create, update and cancel the meetings Pimon books | Sensitive |

Gmail scopes are deliberately **not** requested. They are "restricted" and need a paid security
assessment. See [12_DECISIONS.md](12_DECISIONS.md).

### Calls we make

| Purpose | API |
|---|---|
| Availability | `POST https://www.googleapis.com/calendar/v3/freeBusy` with `items: [{id: "primary"}]`, using each person's own token |
| Create a meeting | `POST /calendar/v3/calendars/primary/events?sendUpdates=all`, with attendees, a description containing the Skedula join link, and `requestId`-style idempotency on our side |
| Reschedule | `PATCH /calendar/v3/calendars/primary/events/{id}?sendUpdates=all` |
| Cancel | `DELETE /calendar/v3/calendars/primary/events/{id}?sendUpdates=all` |

With `sendUpdates=all`, Google emails the invite to every attendee, including Outlook and other
non-Google addresses.

### Setup (one time, by the project owner)

1. [Google Cloud Console](https://console.cloud.google.com/) → create a project, for example
   "Skedula".
2. **APIs & Services → Library** → enable **Google Calendar API**.
3. **OAuth consent screen** → User type **External** → app name, support email, logo. Add the
   scopes above. Add yourself and your testers as **Test users**.
4. **Credentials → Create credentials → OAuth client ID** → **Web application**.
   - Authorised redirect URI (local): `http://localhost:4050/api/app/auth/google/callback`
   - Add the staging and production URIs when those exist.
5. Put the client id and secret in `api/.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

### Limits to know

- **Testing mode:** at most 100 test users, and refresh tokens **expire after 7 days**, so
  testers must sign in again weekly. This is expected until the app is verified.
- **Before a public launch:** submit the app for **verification** (privacy policy URL, homepage,
  a demo video of the scopes in use). This takes days to weeks.

---

## Microsoft (sign-in + Outlook calendar)

### What we ask for

| Scope | Why |
|---|---|
| `openid`, `profile`, `email`, `offline_access`, `User.Read` | Sign-in and refresh tokens |
| `Calendars.ReadWrite` | Read availability and create, update and cancel meetings |

### Calls we make

| Purpose | Microsoft Graph |
|---|---|
| Availability | `GET /me/calendarView?startDateTime=…&endDateTime=…` (own calendar, own token), reduced to busy intervals |
| Create a meeting | `POST /me/events` with attendees and the join link in the body. Outlook sends the invites |
| Reschedule | `PATCH /me/events/{id}` |
| Cancel | `POST /me/events/{id}/cancel` |

### Setup (one time)

1. [Entra admin center](https://entra.microsoft.com/) → **App registrations → New registration**.
2. Supported account types: **Accounts in any organizational directory and personal Microsoft
   accounts** (multi-tenant + personal).
3. Redirect URI (Web): `http://localhost:4050/api/app/auth/microsoft/callback`
4. **Certificates & secrets** → new client secret.
5. **API permissions** → Microsoft Graph → delegated: the scopes above.
6. Put the values in `api/.env` as `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` and
   `MICROSOFT_TENANT=common`.

### Limits to know

- Some companies require an **IT admin to approve** third-party apps before employees can
  consent. The sign-in page shows "Your organisation needs to approve Skedula" when that happens.
- Publisher verification (a Microsoft Partner ID) removes the "unverified" warning. It's optional
  for development.

---

## Token handling (both providers)

- Access and refresh tokens are encrypted with AES-256-GCM before storage (`TOKEN_ENCRYPTION_KEY`).
  They never reach the browser or ai-service.
- Expired access tokens are refreshed automatically, one refresh at a time per account.
- A refresh failure (revoked access, or the 7-day testing expiry) marks the account `revoked`.
  The user sees "Reconnect your calendar", and Pimon reports that the availability couldn't be
  checked. It never guesses.

## Mixed workspaces

A workspace can mix Google and Microsoft users. Availability is always read from **each person's
own** connected account. The meeting is created on the **organiser's** calendar, and that provider
sends invites to everyone else, whatever their provider.

---

## LiveKit (video room)

- **Self-hosted** (D42): the `livekit` service in `docker-compose.local.yml`
  (`livekit/livekit-server`, config `infra/livekit/livekit.local.yaml`; ports 7880 signalling,
  7881/tcp and 7882/udp media). Production runs the same server on our own machine, behind TLS
  (`wss://`) with TURN for strict networks.
- `api` creates the room itself (`auto_create: false`) and mints a **10-minute token** per person (LiveKit refreshes it while connected) (`MeetingService.joinMeeting`): room =
  `skedula-<meetingId>`, identity = user id, only room-join/publish/subscribe grants. It also calls
  LiveKit's RoomService to close a room (End for everyone, deleting a live meeting).
- LiveKit calls `POST /api/livekit/webhook` (signed with the same key/secret); `room_finished`
  ends the meeting.
- Env (api): `LIVEKIT_URL` (what browsers connect to, `ws://localhost:7880` locally),
  `LIVEKIT_HOST` (how the api reaches the server, `http://livekit:7880` in Docker),
  `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` (the server gets the same pair as `LIVEKIT_KEYS`; locally
  `LIVEKIT_DEV_SECRET`). Unset → meetings work without video (`VIDEO_OFF`).
- Version 2: LiveKit Agents (Python) running in ai-service for live transcription and voice.

## LLM (NVIDIA NIM, OpenAI-compatible)

Pimon calls any **OpenAI-compatible** endpoint. The provider is chosen in `ai-service/.env`:

| Variable | Current value | Notes |
|---|---|---|
| `OPENAI_BASE_URL` | `https://integrate.api.nvidia.com/v1` | Leave unset to use api.openai.com |
| `OPENAI_API_KEY` | an `nvapi-…` key | From build.nvidia.com |
| `OPENAI_MODEL` | `nvidia/nemotron-3.5-lightning-30b-a3b` | |
| `LLM_ENABLE_THINKING` | `false` | Sends `chat_template_kwargs.enable_thinking`. Leave unset for OpenAI, which rejects the field |
| `LLM_REASONING_BUDGET` | 1024 | Only used when thinking is on |

**Measured on 2026-10-27:**

| Test | Thinking off | Thinking on |
|---|---|---|
| First token | 0.4–0.7 s | 7.4 s (after ~2,300 chars of reasoning) |
| Short answer, total | 1.2–1.6 s | 7.8 s |
| Tool call (`list_teams` with `mine=true`) | ✅ 1.3 s, correct arguments | ✅ 1.1 s |
| Full Pimon turn through the API (tool + answer) | 2.4–4.4 s | not tested |
| Hinglish | ✅ answers in Hinglish | |

Thinking stays **off**. Tool calling works without it and replies are about 5× faster. Turn it on
only for a feature that needs deeper reasoning, after measuring it.

- Everything provider-specific is in `ai-service/app/services/llm_client.py`. Switching
  providers is a change to `.env`, not to code.
- **Embeddings** for document search (Phase 4) still need a model choice. NVIDIA NIM also offers
  embedding models, so the provider and dimensions are decided in Phase 4 and recorded in
  [12](12_DECISIONS.md).
- The old OpenAI key returned 401 and has been replaced.


## Embeddings for meeting documents (D44, optional)

`EMBEDDING_MODEL` (ai-service) on the same OpenAI-compatible endpoint as the LLM. Unset = keyword
search only (PostgreSQL full-text with LLM-made keywords), which is the baseline. Any provider
error falls back to keywords for that document or question. See `docs/08`.
