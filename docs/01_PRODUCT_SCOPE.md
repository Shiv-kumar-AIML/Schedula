# 01 · Product scope

## What Skedula is

A company keeps its team in Skedula. Anyone on the team signs in with Google or Microsoft and asks
**Pimon**, the assistant, to set up a meeting:

> "Set up 30 minutes with Suraj and Raj tomorrow about the API design."

Pimon finds the people and checks their calendars. It proposes a time that works for everyone and
asks for confirmation. Then it creates the meeting and sends the invites. Documents can be attached
to the meeting. When the meeting starts, everyone joins Skedula's own video room, and Pimon is
there as a chat assistant that answers questions from those documents.

## Who uses it

| Person | Example | What they do |
|---|---|---|
| **Workspace owner** | Founder of Mind Roots | Creates the workspace, invites the team, manages settings |
| **Admin** | Office manager | Manages members and teams |
| **Member** | Developer, HR, team lead | Schedules meetings with Pimon, attaches documents, joins meetings |
| **External guest** | A fresher being interviewed, a client | Gets an invite by email and joins the meeting from a link, with no account. Sees only what is shared with all attendees |

## The four parts

| Part | What it covers |
|---|---|
| **1. Sign-in & workspace** | Sign in with Google or Microsoft (the calendar is connected in the same step), create or join a workspace by invite link, roles |
| **2. Team directory and chat** | Members, teams (for example "Dev Team"), whose calendar is connected. Each team has its own chat channel; anyone can message a colleague directly or start a group, and share files ([14](14_TEAM_CHAT.md)) |
| **3. Scheduling with Pimon** | Natural-language request → people → availability → slot → confirmation → calendar event and invites |
| **4. Meetings** | Meeting page, attached documents with visibility, Skedula video room, shared and private Pimon chat that answers from the documents |

## Two core scenarios

**Team meeting.** A developer at Mind Roots asks Pimon for a meeting with two teammates. Pimon
checks all three calendars, offers the free slots, and on confirmation books the meeting and
invites them. The project documents are attached. In the meeting, anyone can ask
"@Pimon what's the deadline in the project plan?" and get an answer with its source.

**Interview.** HR asks Pimon to schedule an interview with a candidate (a Gmail address) and
attaches the resume. Pimon finds a slot that suits the interviewers and invites the candidate. The
resume stays **team only**. During the interview, interviewers ask Pimon in their **private**
panel ("what React experience does the resume show?"), and the candidate never sees it.

## In scope (version 1)

- Sign-in with Google and Microsoft only, plus a connected calendar.
- Workspaces, invite links, roles, teams. **A workspace belongs to one company email domain**: it is created with a
  company address, and only accounts on that domain can join (D23).
- Team chat: team channels, direct messages and groups, with files, reactions, read receipts and
  presence ([14](14_TEAM_CHAT.md)).
- Pimon chat for scheduling: find people, check availability, propose slots, draft the
  title and agenda, create the meeting after confirmation, reschedule and cancel.
- Calendar events on the organiser's Google or Microsoft calendar, with invites sent by that
  provider.
- External attendees by email, who join as guests.
- Documents attached to meetings, with **Team only** / **All attendees** visibility.
- Skedula video room (LiveKit) with a shared meeting chat and a private Pimon panel.
- Pimon answers from the meeting's documents, with citations.
- Dark, premium UI with the 3D Pimon orb. The design is set in [CLAUDE.md](../CLAUDE.md).

## Out of scope for now

| Not now | Why |
|---|---|
| Reading or summarising Gmail/Outlook mail | Restricted Google scopes need a heavy security review. Scheduling doesn't need it |
| Email/password accounts | Scheduling requires a connected calendar anyway, so one sign-in does both |
| Pimon joining Google Meet / Teams calls as a bot | Costly and fragile. We host our own room instead |
| Projects, Knowledge modules | Documents attached to meetings cover the need for v1. (Tasks moved into scope: D36, `16_TASKS.md`) |
| Live transcription, voice Q&A, meeting summaries from audio | Version 2, on top of the video room |

## What success looks like

1. A new company can sign up, invite its team and have everyone's calendar connected in minutes.
2. "Meeting with Suraj and Raj tomorrow" ends with a real event on all three calendars,
   without leaving Skedula.
3. In the meeting, a question about an attached document gets a correct answer with its source,
   and a guest never sees a team-only document.
4. Pimon never claims something happened that didn't.
