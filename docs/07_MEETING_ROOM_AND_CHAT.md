# 07 · Meeting room and chat

Meetings happen in Skedula's own video room (self-hosted LiveKit, D42). **Built:** meetings, RSVP,
agenda, the meeting chat, the video room, guest links (D43), documents and Pimon inside the room
(D44, `docs/08`), conflicts and urgent meetings (D45), calls (D46) and `@Pimon` in the meeting's chat
(D47). **Planned:** guests asking, transcription (marked below).

## What a meeting is (built, D42)

A meeting is a Skedula calendar entry of kind `MEETING` (D28): made from the calendar dialog or
"New meeting" on the Meetings page (or proposed by Pimon), with its organiser (the creator) and
attendees (workspace colleagues). On top of the calendar entry it has:

| Field | Meaning |
|---|---|
| `agenda` | Set by the organiser only, up to 4000 characters |
| `meetingStatus` | `SCHEDULED` → `LIVE` (first person in the room) → `ENDED`. A CHECK keeps it to meetings |
| `startedAt`, `endedAt` | When it went live / ended |
| `conversationId` | Its chat: a team-chat conversation of kind `MEETING` |
| attendee `response` | `PENDING`, `ACCEPTED`, `DECLINED` (+ `respondedAt`). The organiser is always going |

Only the organiser and attendees can see a meeting; anyone else, and every other company, gets 404.
All the rules are in `api/src/services/MeetingService.ts`; routes in `routes/app/meetings.ts`.

| Page | What it does |
|---|---|
| `/app/meetings` | Your week (count, time in meetings, replies waiting), "Next" with Join, Upcoming / Past, search |
| `/app/meetings/:id` | Time, place, people with their replies, Going / Can't make it, agenda (organiser edits), Edit (calendar dialog), Chat, Join, End for everyone |
| `/app/meetings/:id/room` | Lobby (camera preview, mic/camera toggles) → the room: video tiles, speaking ring, screen share, the meeting chat and who's here in a side panel (full screen on a phone), Leave, End for everyone |

The calendar's event dialog and Home's Today tile link to the meeting (Join when the room is open).

## Joining

| Who | Link | Checks |
|---|---|---|
| Member (built) | `/app/meetings/{id}/room` | Signed in, in the meeting's workspace, and an attendee (or the organiser). Another workspace's meeting reads as "not found" |
| Guest (built, D43) | `/join/{guestToken}` | The organiser invited them by name. No account. Only while a member has the meeting LIVE (the page waits), until it ends or the organiser removes them. Name = the organiser's + "(guest)" |

`POST /api/app/meetings/:id/join` returns a LiveKit ticket: identity = user id, name and avatar in
its metadata, room = `skedula-<meetingId>`, publish/subscribe for audio, video, screen share and
data, valid **10 minutes** — only long enough to connect; LiveKit refreshes it for people in the room, so a copied ticket can't be replayed. The API creates the room itself (LiveKit's `auto_create` is off), so an old ticket can't reopen a closed room. Someone taken off a live meeting is removed from its room at once; a live meeting changed into busy time closes its room. The room is open from **15 minutes before the start until an hour after
the end** (and whenever it is LIVE); never for all-day meetings or after it ended. The first ticket
makes the meeting LIVE and tells the others (`meeting.started`). Media flows browser ↔ LiveKit
only; Skedula stores none of it.

Ending: the organiser's **End for everyone** (`POST /:id/end`) closes the LiveKit room; otherwise
LiveKit closes an empty room after 20 s and calls `POST /api/livekit/webhook` (`room_finished`,
signed with our API secret, body hash checked). **After the scheduled end** the meeting becomes ENDED;
**before it**, it goes back to SCHEDULED and can be joined again, so a failed connection or everyone
stepping out never ends a meeting early. Changing a meeting
keeps its chat in step (title, people); deleting a LIVE one closes the room.

## Conflicts and urgent meetings (built, D45)

The meeting dialog (`components/calendar/EntryDialog.tsx`) checks everyone's calendar while you choose
(`useTimeCheck` → `POST /calendar/conflicts`) and says it next to the save button: "Everyone is free" or
"<person> has a conflict", with when they are busy, better times, and people whose Google/Outlook
calendar isn't connected. Rules in `ConflictService.ts` (`docs/06` "Conflicts").

| Case | What happens |
|---|---|
| Someone is busy or on leave | Amber panel with their name and time, up to 3 times everyone can make. The button reads **Invite anyway** |
| Their calendar fills up while you type | Saving returns 409 `CONFLICT` with the new clash; the dialog shows it and nothing is saved |
| You are double-booked yourself | The same check: "You have a conflict" |
| Outside someone's working hours | A note, not a conflict |
| **Urgent** | Saved over other plans. Everyone gets `meeting.urgent` (can't be switched off in the bell) |
| **Urgent + Now** | The organiser goes into the room and everyone's screen rings |
| Changing a meeting | It never clashes with itself; moving it or cancelling it tells everyone (`meeting.changed`) |

## Calls (built, D46)

A call is a meeting that starts now (`instant`), usually from a chat, so the room, documents, Pimon,
guests and permissions are the same code. Rules in `services/CallService.ts`.

- **Start:** `POST /chat/conversations/:id/call`, the Call button, or Pimon's `start_call` card. The chat
  it came from is its chat. Up to 50 people; a bigger chat plans a meeting.
- **Who rings:** people who are free. Busy or away people aren't interrupted: bell and chat card only.
  **Urgent** rings everyone. If calendars can't be read within 4 s, everyone rings.
- **One call per chat:** calling again joins the open one (enforced by the database). Making a running
  call urgent rings whoever isn't in it yet. **Ring again** in the room does the same for missing people.
- **Ringing:** `call:ringing` shows the incoming-call card on every open tab (sound in one tab) for 40 s.
  It stops when you answer or decline anywhere, or the call ends. In another room it stays silent.
- **Ending:** everyone goes back to the chat. A call is over as soon as its room is empty; one nobody
  joined is closed after 10 minutes (maintenance job). Its card then says how long it lasted, or
  "No answer" with **Call again**.
- `?join=now` on the room's address goes straight in, microphone on and camera off.

## Guests (built, D43)

- **Invite:** the organiser, on the meeting page → Guests → **Invite a guest** (name, optional
  email) → **Create link**. The link `/join/<token>` is shown once with Copy; only its hash is
  stored. Up to 20 per meeting. No email is sent (yet) — the organiser shares it.
- **Join:** the guest opens the link — no sign-in. The lobby shows the company, who invited them,
  "Joining as <name> (guest)", and waits ("Waiting for <organiser> to start…", checked every 10 s)
  until a member has started the meeting. Then **Join now**: video, mic, screen share, people.
- **What a guest can't do:** see or write the meeting chat, see emails, open any other page, start
  or end the meeting, or send room data messages.
- **Remove:** the organiser's ✕ next to the guest — the link stops (404) and LiveKit takes them out
  of the room at once ("The organiser removed you from this meeting"). When the meeting ends, the
  link says it has ended (410).
- Attendees see guests by name; the organiser also sees their email and whether they joined.
- **Every arrival is checked:** LiveKit's `participant_joined` webhook makes the API re-check the
  person against the meeting as it is now (guest not removed; member still invited and active;
  meeting not ended) and remove them if not — so a ticket handed out just before a removal can't
  be used after it.

## The meeting chat (built)

One per meeting, made the first time someone opens the meeting. It is an ordinary team-chat
conversation (`kind = MEETING`, `docs/14_TEAM_CHAT.md`) whose members follow the invite: someone
removed from the meeting leaves the chat (their messages stay), someone added joins it. It can't be
renamed, added to or left by hand, and it stays after the meeting ends. Guests never see it
(the room's chat panel says so when guests are invited). In the room it is the side
panel; in Chat it links back to the meeting.

## Room layout (planned additions: Ask Pimon tab, documents, agenda in the bar)

```
┌──────────────────────────────────────────────┬──────────────────────────┐
│                                              │  Chat  |  Ask Pimon 🔒   │  ← tabs
│          video tiles / screen share          │                          │
│                                              │  shared chat or          │
│                                              │  private Pimon thread    │
├──────────────────────────────────────────────┤                          │
│  mic · camera · share · leave   [Docs] [Agenda]  │  [ message… ] [send]  │
└──────────────────────────────────────────────┴──────────────────────────┘
```

On a phone, the side panel becomes a bottom sheet.

## Pimon in the room (built, D44 — details in `docs/08`)

The room's side panel has **Chat · Pimon · Docs · People** (members only), and the controls gain
✨ **Ask Pimon**. A question is private by default or shared with everyone in the meeting; Pimon
answers from the meeting's documents, details, agenda and recent chat, with numbered sources.
The meeting page has the same Ask Pimon and Documents cards.

## The two ways to ask (built)

| Where | Who sees the answer | Sources |
|---|---|---|
| `@Pimon` in the meeting's chat, or replying to its answer (D47) | Everyone in the meeting | This meeting's documents, details, agenda and chat, with numbered citations |
| **Ask Pimon** panel (D44) | Only the asker, unless shared | The same |

Pimon never answers a message that isn't for it. Each answer sits under its question and names the
asker, so several at once never mix; each runs with the asker's own permissions. At most 3 replies are
written at once per chat. Guests see neither (D43).

**Doing something from a meeting** ("@Pimon book a follow-up tomorrow at 4") gives a card in the chat;
only the asker can confirm it.

**Still to come:** documents marked for guests, and guests asking.

## Realtime events

**Built:** meetings use the app's one push connection (CLAUDE.md "Realtime is push-only"):
`meeting:changed` `{ id, status? }` goes to the organiser and attendees after an RSVP, an agenda
change, going live or ending; the meeting chat uses the normal chat events. Presence in the video
room comes from LiveKit itself.

Calls add `call:ringing` and `call:stopped`; `@Pimon` answers arrive as `message:new` and then
`message:updated` (`docs/14`).

## Meeting lifecycle

`SCHEDULED` → (first person joins) `LIVE` → (the organiser ends it, or the last person leaves after the
scheduled end) `ENDED`. The room emptying before the scheduled end → back to `SCHEDULED`.
Cancelling = deleting the calendar entry (planned: a `CANCELLED` state that keeps the chat).

- After `ENDED`, members can read the chat and documents, but nobody can rejoin the video.
- Guests lose access when the meeting ends.

## Version 2 (later)

- **Live transcription** with LiveKit Agents in ai-service. Captions, and Pimon can use "what was
  said" as context.
- **Voice:** "Hey Pimon". One spoken question at a time. Pimon answers by voice and in the shared
  chat, and stops when someone talks over it.
- **After-meeting summary** from the transcript: decisions and action items, as a draft for the
  organiser.
- A clear on-screen indicator whenever transcription is on, and the organiser can turn it off.
