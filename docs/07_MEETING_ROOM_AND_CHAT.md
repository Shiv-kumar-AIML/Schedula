# 07 · Meeting room and chat

Meetings happen in Skedula's own video room (LiveKit). Pimon is in the room as a chat assistant.
Everything here is **planned** (Phase 5).

## Joining

| Who | Link | Checks |
|---|---|---|
| Member | `/app/meetings/{id}/room` | Signed in, in the meeting's workspace, and an attendee (or the organiser). Another workspace's meeting reads as "not found" |
| Guest | `/join/{guestToken}` | The token is valid for this meeting, from 15 minutes before the start until the meeting ends. The guest enters a display name and needs no account |

The api mints a LiveKit room token: identity = user id or `guest:<attendeeId>`, room =
`meeting.roomName`, with publish and subscribe for audio, video and screen share, valid for 2 hours.

## Room layout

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

## Two chats

### 1. Shared meeting chat (one per meeting)

- The normal group chat. Everyone in the meeting, guests included, sees it.
- **Pimon replies only when asked:** the message contains `@Pimon`, or it is sent with **Ask
  Pimon**. Pimon never answers ordinary messages, so it never takes over the conversation.
- Pimon's answer appears **as a reply to the question**, with the asker's name above it.
- **Documents Pimon may use here:** only those every person currently in the room may see. If a
  guest is present, that means only **All attendees** documents.
- If the answer is only in a team-only document, Pimon says: "That's in a team-only document. Ask
  me in your private panel."

### 2. Private "Ask Pimon" panel (one per person per meeting)

- A thread between one person and Pimon. Nobody else sees it.
- Uses every document **that person** may see. Members see team-only documents. Guests see only
  All attendees documents.
- The interview case: the interviewer asks about the resume here while the candidate is in the call.

| Where the question is asked | Who sees the answer | Documents Pimon searches |
|---|---|---|
| Shared chat | Everyone in the room | Documents visible to **everyone present** |
| Private panel | Only the asker | Documents visible to **the asker** |

## Many people asking at once

Every question is its **own turn**, processed independently.

| Rule | Value | Why |
|---|---|---|
| Questions answered in parallel per meeting | **3** | Fast answers without a runaway LLM bill |
| Open questions per person | **1** | One person can't flood the queue |
| Queue beyond the limit | FIFO, shown as "Pimon is answering 3 questions, yours is next" | Clear expectations |
| Duplicate within 30 seconds | Not re-answered. Points to the existing answer | Two people often ask the same thing |
| Failure | Only that answer shows **Retry**. Nothing else is affected | Isolation |

How parallel answers stay clear:
- Each answer is threaded **under its question** (`replyToId`) and labelled with the asker. Two
  answers streaming at once never mix.
- The context sent with a question is a **snapshot**: the last 20 shared messages at the moment it
  was asked, plus the meeting title, agenda and attendee names. A question never depends on
  another answer that is still streaming.
- Each question runs with **the asker's permissions**. The API passes ai-service the list of
  allowed document ids for that question.

**Actions in a meeting** (for example "@Pimon book a follow-up tomorrow at 4"):
- They go through the normal approval card. **Only the asker** can confirm.
- One action runs at a time per meeting (a lock). A second request waits with "A follow-up is
  already being set up."

## Realtime events

There is one Socket.IO namespace `/meetings`, and one room per meeting.

| Event | Direction | Payload |
|---|---|---|
| `room:join` | client → server | `{ meetingId }` (auth from cookie or guest token) |
| `room:presence` | server → room | `{ participants: [{id, name, kind}] }` |
| `chat:send` | client → server | `{ meetingId, text, visibility: 'shared' \| 'private', askPimon?: boolean }` |
| `chat:message` | server → room / person | the saved `MeetingMessage` |
| `pimon:queued` | server → asker (shared: room) | `{ questionId, position }` |
| `pimon:status` | server → same audience | `{ questionId, label }` ("Searching the project plan…") |
| `pimon:delta` | server → same audience | `{ questionId, answerId, delta }` |
| `pimon:done` | server → same audience | `{ questionId, message, sources[] }` |
| `pimon:error` | server → same audience | `{ questionId, message, retryable }` |

"Same audience" means the whole room for shared questions, and only the asker for private ones.

## Meeting lifecycle

`SCHEDULED` → (first person joins) `LIVE` → (last person leaves, or the organiser ends it) `ENDED`.
`CANCELLED` can happen any time before `LIVE`.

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
