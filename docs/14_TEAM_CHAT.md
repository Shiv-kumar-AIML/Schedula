# 14 · Team chat

People in a workspace talk to each other in Skedula, the way they would in Teams or Slack:
team channels, direct messages and groups, with files and reactions. Everything here is **Built**
(phase 3.5 in [11_ROADMAP.md](11_ROADMAP.md)). Chat inside a meeting room is a separate thing
([07](07_MEETING_ROOM_AND_CHAT.md), planned).

## Who belongs where

```
Company (workspace, locked to @company.com)
 ├── Teams ─────────── each team has ONE channel (#dev-team)
 │                     you're in the channel exactly while you're in the team
 ├── Direct messages ─ two people; the pair always shares one conversation
 └── Groups ────────── a named set of people; anyone in it can add people or leave
```

| Kind | Who can read and write | How you get in | How you get out |
|---|---|---|---|
| **TEAM** channel | Members of the team, live from `TeamMembership` | The lead (or a workspace manager) adds you to the team | Leave the team, or be removed |
| **DIRECT** | The two people | Either opens it (People page → message icon, or **New message**) | Can't leave |
| **GROUP** | Current members | Created with you in it, or a member adds you | **Leave group** |

- A team member sees the channel's **whole history**, including messages from before they joined.
- Removing someone from a team removes the channel **and its files** for them on their next
  request. The realtime connection stops pushing to them immediately.
- Everyone you can chat with is in your workspace. People from another company can't be
  messaged and can't see anything. Joining is locked to the company domain (D23).
- Another workspace's conversation, or one you're not in, reads as **404**, never 403.

## What's in a conversation

| Feature | Rules |
|---|---|
| Messages | Up to 4,000 characters. Light markdown: bold, italics, `code`, lists, quotes, links. Never raw HTML. 1–3 emoji alone are shown large |
| Replies | Quote another message in the same conversation. Clicking the quote scrolls to the original |
| Edit | Your own messages. Shows "(edited)" |
| Delete | Your own, or anyone's if you're the workspace **Owner/Admin**. Text, files and reactions are removed; "This message was deleted" stays in place |
| Reactions | A single emoji per reaction. Click again to remove. Up to 20 different emoji per message |
| Files | Up to 25 MB each, 10 per message. Images, PDF, Word/Excel/PowerPoint (also legacy .doc/.xls/.ppt), ZIP, txt/md/csv/json. The type is detected from the file's **bytes**, not its name. SVG and HTML are refused |
| Unread | Others' messages after your read mark. Opening a conversation marks it read. A "New" divider shows where unread messages began |
| Read receipts | Direct messages: "Seen". Groups and channels: "Seen by …" under your latest message |
| Typing | "Amit is typing…" in the header, the list and above the box |
| Presence | Online dot. Online means at least one open Skedula tab |
| Notifications | A toast for a new message in a conversation you're not looking at. The sidebar shows the total unread |

Keyboard: **Enter** sends, **Shift+Enter** adds a new line, **↑** in an empty box edits your
last message, **Esc** cancels a reply or edit. Files can be dropped onto the conversation or pasted.

## How it works

```
Browser ──REST (cookie + CSRF)──▶ api ──▶ PostgreSQL
   ▲                               │
   └──── Socket.IO (push only) ◀───┘  emitToUsers(org, recipients, event)
```

- **Every write is REST** (`/api/app/chat/*`, below). It is validated with zod, access is
  re-checked, the change is saved, and then the API pushes it.
- **The socket is push-only.** The browser sends exactly one thing over it: typing signals,
  which the server throttles and access-checks.
- **Recipients are computed at send time** from current membership (team members, or active
  group members), filtered to people still active in the workspace. Each user listens on a
  private room for one workspace. There are no per-conversation subscriptions to go stale.
- **Socket auth** uses the same httpOnly access cookie as the REST API, plus the same active
  membership check. The `Origin` header must be an allowed web origin, which blocks cross-site
  WebSocket hijacking. Membership is re-checked every 2 minutes, and a removed user's socket is
  closed. An expired access cookie makes the client refresh its session and reconnect.
- **After a reconnect** the browser reloads the list and the open conversation, so nothing
  missed while offline is lost.
- **Presence** is read from the open sockets themselves (`fetchSockets()`), across every API
  instance via the Socket.IO Redis adapter when `REDIS_URL` is set. "Online" is announced on
  every connect; "offline" only when the person's last socket on any instance closes. Nothing
  is counted, so a crashed instance can't leave someone stuck online. `e2e/scale.mjs` proves it
  with two instances.

### Realtime events (server → browser)

| Event | Payload | When |
|---|---|---|
| `message:new` | `{conversationId, message, clientId, conversation: {lastMessageAt, lastMessagePreview, lastMessageAuthor}}` | A message is sent. `clientId` matches the sender's optimistic copy |
| `message:updated` | `{conversationId, message}` | Edited or deleted |
| `reaction:updated` | `{conversationId, messageId, reactions}` | Someone reacted or removed a reaction |
| `conversation:read` | `{conversationId, userId, lastReadAt}` | Someone read up to now (your other tabs clear their badge; others see "Seen") |
| `leave:changed` | `{id}` | A leave you're part of was applied, decided, cancelled or adjusted (`services/LeaveService.ts`). The Leave page reloads |
| `task:changed` | `{taskId}` | A task you're part of was created, changed, finished or commented on (`services/TaskService.ts`). Task lists, the open task and Home's tasks card reload |
| `notification:new` | `{notification}` | A new entry in your bell (someone joined, a detail to fix…), saved by `services/NotificationService.ts`. The bell updates and a toast shows it |
| `calendar:changed` | `{action: added\|changed\|removed, entryId, title, by}` | A Skedula meeting you're on was added/changed/removed (sent to the people invited, not the organiser). The Calendar page reloads and a toast says who did what |
| `conversation:changed` | `{conversationId}` or `{teamId}` | Created, renamed, members changed, team changed. The list reloads |
| `typing` | `{conversationId, userId, name}` | Someone is typing (expires after ~4 s) |
| `presence:snapshot` / `presence:update` | `{userIds}` / `{userId, online}` | On connect / when someone comes or goes |

Browser → server: `typing` `{conversationId}` only.

## Files

- Upload first (`POST …/attachments`, multipart field `file`). The file is stored privately under
  `UPLOAD_DIR/<organizationId>/<uuid>` (`services/StorageService.ts`) as a **pending**
  attachment that only its uploader can see. It's attached when the message is sent.
- Downloads always go through `GET /chat/attachments/{id}`, which re-checks access on every
  request. Images are served inline, everything else as a download. Responses send
  `nosniff`, a sandbox CSP and `Cross-Origin-Resource-Policy: same-site`.
- Deleting a message deletes its files. Uploads never sent are cleaned up after a day. The API
  writes chat files only through `StorageService`. Production keeps them on the `api_uploads`
  volume; S3-compatible storage is a configuration change later.

## Limits

| Limit | Value | Env |
|---|---|---|
| Chat writes (send, edit, react, start a chat) | 120 per minute per user | `CHAT_MESSAGE_RATE_LIMIT_MAX` |
| Uploads | 60 per 10 minutes per user | `CHAT_UPLOAD_RATE_LIMIT_MAX` |
| Group size | 50 people | |
| History page | 50 messages (max 100) | |

## Not yet

- @mentions, threads (replies are quotes, not threads), search inside messages, pinning.
- Pimon in team chat (for example "@Pimon find a time for this team"). Today the **Find a time**
  button opens Pimon with that request pre-filled.
- Team files as Pimon's knowledge (RAG over files shared in a channel). That comes with
  documents in phase 4, using the same visibility rules.
- Push notifications outside the browser, and email digests.
