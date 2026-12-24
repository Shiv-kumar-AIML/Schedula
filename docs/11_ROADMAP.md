# 11 · Roadmap

We build one complete, tested slice at a time. A phase is done when its **acceptance criteria**
pass end to end in the browser, not when the code compiles.

## Status at a glance

| Phase | What | Status |
|---|---|---|
| 0 | Foundation: three services, auth, workspaces, teams, Pimon chat | ✅ Done |
| 0.5 | Design: dark theme, 3D orb, landing page, app shell, chat UI | ✅ Done |
| 1 | Google/Microsoft sign-in, workspace creation, invites, teams as groups | ✅ Built. **Real Google/Microsoft sign-in still to verify once credentials exist** |
| 1.5 | Company email-domain lock + team chat (channels, DMs, groups, files, realtime) | ✅ Done ([14](14_TEAM_CHAT.md)) |
| 2 | Calendar connection, availability, slot finding | ✅ Built. **Real Google/Microsoft calendars still to verify** (needs OAuth test users) |
| 3 | Approvals + booking meetings with Pimon | 🟡 Approval flow built (Pimon adds busy time/meetings to Skedula's calendar after your Confirm). Booking with email invites and Google/Outlook still to do |
| 4 | Meetings page + documents | 🟡 Meetings page, RSVP, agenda, meeting chat built (D42). Documents for Pimon (D44), conflicts and urgent meetings (D45) built. Document visibility per guest to do |
| 5 | Video room + meeting chat + Pimon answers from documents | 🟡 Own video room (self-hosted LiveKit) + meeting chat (D42) + guest links (D43) + documents and Pimon answering from them, in the room and on the meeting page (D44) built. `@Pimon` in every chat, the meeting's included (D47), and calls (D46) built. Transcription to do |
| 6 | Interview mode, guests polish, pre-meeting brief | ⏳ |
| 7 (v2) | Live transcription, voice, summaries from audio | Later |

## Blockers (need the project owner)

| Needed for | What | Where to put it |
|---|---|---|
| Phase 1 | **Google OAuth client** ([setup](05_INTEGRATIONS.md#setup-one-time-by-the-project-owner)) | `api/.env` → `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| Phase 1 | **Microsoft app registration** ([setup](05_INTEGRATIONS.md#setup-one-time)) | `api/.env` → `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` |
| Production video | A public `wss://` address and TURN for the self-hosted LiveKit (local runs in Docker already) | server config + `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` |

---

## Phase 1: Sign-in with Google / Microsoft, workspaces, invites

**Build**
- OAuth routes for both providers (PKCE + state). `ConnectedAccount` with encrypted tokens.
- Remove email/password (`/auth/register`, `/auth/login`, `passwordHash`) and the sign-in forms.
- Onboarding: create a workspace, or accept an invite.
- Invitations (email + link). Optional domain auto-join setting (off by default, no free-mail
  domains).
- Settings → Members: roles, deactivate. Settings → Connected accounts.

**Accepted when**
1. A new person signs in with Google, creates "Mind Roots" and lands on Home as Owner.
2. A second person signs in with Microsoft through an invite link and appears as a Member.
3. Deactivating that member logs them out on their next request.
4. Tokens in the DB are encrypted. No token appears in any API response or log.
5. Tests cover: the OAuth callback (state mismatch rejected), invite acceptance, an expired invite,
   and tenant isolation.

## Phase 2: Calendar availability and slots

**Build**
- `CalendarProvider` interface with Google and Microsoft adapters: `getBusy`. Token refresh.
- `UserPreference` (working hours, timezone).
- `SchedulingService` (deterministic, see [06](06_PIMON_AGENT_AND_TOOLS.md#scheduling-logic)).
- `/calendar/availability`, `/calendar/slots`, `/people/resolve`.
- Pimon tools: `find_people`, `check_availability`, `find_meeting_slots`.
- Member lists show "calendar connected" per person.
- Calendar page (`/app/calendar`), laid out after ai-tradesman's calendar: **My calendar** (day /
  week / month of your own meetings; toolbar with search and a view switcher; chips coloured by
  kind — video call, in person, meeting, all-day — with "needs your reply" dashed; hover card,
  details dialog with Join / Open links; side panel with your connection, "Show" filters with
  counts, Today and Coming up; working hours shaded, a "now" line). Built on our own grid, not
  FullCalendar (CLAUDE.md: shadcn only), **Find a time** (with a
  day timeline) and **Settings** (connect/reconnect, working hours and timezone). Tab in `?tab=`.
- Pimon `my_agenda`: "what's on my calendar tomorrow?".
- **Add to the calendar** (D28): "New event", or click an empty slot/day → a **Meeting** (invite
  colleagues; it shows on their calendars, live) or **Busy time** (just for you). Edit/remove your
  own. "Find a time" slots have **Add to calendar**. Skedula entries count as busy for everyone's
  scheduling. Not pushed to Google/Outlook and no email invites yet — that's Phase 3 booking.

**Built (2026-11-20).** Everything above. Free/busy only (never event details). Expired tokens are
refreshed; a refused refresh marks the account `revoked` and the person shows as "reconnect".
`find_meeting_slots` requires at least one colleague id from `find_people`, and the prompt forbids
Pimon from working out times itself (see D27). Covered by `api/tests/services/scheduling.test.ts`,
`api/tests/app/calendar.test.ts`, `ai-service/tests/test_calendar_tools.py` and
`e2e/calendar.mjs` (London + Kolkata working hours, unknown calendars, scoping, real-model Pimon).

**Accepted when**
1. "When are Suraj and Raj free tomorrow?" returns slots that match their real calendars.
2. Two people named Suraj → Pimon asks which one.
3. A member without a connected calendar is reported as unknown, never as free.
4. Unit tests for slot finding: timezones, working hours, no slot, DST change.

## Phase 3: Approvals and booking

**Build**
- `ApprovalRequest` with approve/reject routes (browser only). SSE frame `approval_required`.
  Confirmation card in chat.
- Agent loop: CHANGE and SENSITIVE tools create approvals instead of being refused.
- `createEvent` / `updateEvent` / `cancelEvent` adapters. `Meeting` + `MeetingAttendee`.
- Pimon tools: `draft_meeting`, `create_meeting`, `reschedule_meeting`, `cancel_meeting`,
  `list_my_meetings`, `get_meeting`.
- Home "Today" and a Meetings list page show real meetings.

**Accepted when**
1. "Meeting with Suraj and Raj tomorrow about the API design" ends with a real event on all three
   calendars and an invite email, after one click on **Send invites**.
2. Nothing is created without that click. Changing the time after approval asks again.
3. Retrying a timed-out booking never creates a duplicate.
4. A slot taken between proposal and confirmation is caught, and new slots are offered.
5. An external email gets the invite.

## Phase 4: Meetings page and documents

**Build**
- ✅ Meeting page: details, attendees with RSVP, agenda (D42). Documents to do.
- Upload, visibility, delete, retention option. Indexing pipeline in ai-service (extract → chunk →
  embed) + pgvector.
- Pimon tool `attach_document` (via approval).

**Accepted when**
1. A PDF, DOCX and PPTX each reach "Ready for Pimon". A scanned PDF reports a clear failure.
2. A guest-visible list never includes team-only documents.
3. Deleting a document removes its file and chunks.

## Phase 5: Video room and Pimon in the meeting

**Build**
- ✅ LiveKit room: tokens, room UI (video, mic, camera, screen share), mobile layout, meeting chat (D42).
- ✅ Guest join links (D43).
- ✅ Calls from a chat (D46), `@Pimon` in the shared chat (D47), the private panel (D44).
- Queue rules shown to people. Queue rules (3 parallel, 1 per person, dedupe).
- `ask_meeting_documents` with hybrid search, citations and the visibility rules.

**Accepted when**
1. Three members and one guest join the same room from different browsers.
2. Two people ask @Pimon at the same moment. Both get correct, separately threaded answers.
3. With the guest present, a shared question whose answer is only in a team-only document is not
   answered from it. The same question in a member's private panel is answered, with a citation.
4. The guest link stops working after the meeting ends.
5. Questions with no answer in the documents get "the documents don't say".

## Phase 6: Interview mode and polish

- `generate_interview_questions` (resume + job description).
- Pre-meeting brief to attendees, 10 minutes before (document summary + agenda).
- `summarize_meeting_notes` from typed notes.
- Optional "pick a time" link for external guests.

## Phase 7 (v2): Voice and transcription

- LiveKit Agents in ai-service: live captions, "Hey Pimon" voice questions, interruption.
- Summaries and action items from the transcript.
- Transcription consent, an on-screen indicator, retention.
