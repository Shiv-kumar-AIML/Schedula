# 02 · User flows

Every flow below is the **target** behaviour. Today the code has email/password sign-in, teams
and Pimon chat with read-only tools. Everything else here is planned
(see [11_ROADMAP.md](11_ROADMAP.md)).

---

## Flow 1: First sign-in and creating a workspace

1. The person opens Skedula and clicks **Continue with Google** or **Continue with Microsoft**.
2. The provider's consent screen asks for: basic profile and email, and the calendar (read
   availability, create events).
3. Skedula receives the account and creates the user and a **connected account**. The calendar
   tokens are stored encrypted.
4. **No workspace yet?** The person chooses **Create a workspace** (name, timezone) and becomes
   its **Owner**.
5. The person lands on Home with Pimon ready.

**If consent is refused for the calendar:** sign-in still works, but Home shows "Connect your
calendar so Pimon can schedule for you", with a button to try again.

## Flow 2: Inviting the team and joining

**The company's domain decides who can join.** A workspace is created with a company address
(`you@mindroots.com`) and is locked to that domain. A personal address (Gmail, Outlook.com…)
can't create one. Every way in (email invite, shared link, auto-join) only admits accounts on
the domain. A link forwarded to someone outside the company doesn't let them in.

1. The Owner or an Admin opens **Team → Invite people** and enters emails (or copies an invite link).
2. Each invitee gets an email: "<Name> invited you to Mind Roots on Skedula".
3. The invitee opens the link, signs in with Google or Microsoft, and joins with role **Member**.
4. Optional workspace setting (default **off**): **auto-join for @mindroots.com**. Anyone signing
   in with that company domain joins without an invite. Free-mail domains such as gmail.com can
   never be auto-join domains.

## Flow 3: Teams

1. **Team → New team**, for example "Dev Team", then add members.
2. Teams let Pimon resolve "my team" or "the dev team" into people.
3. Every team has its own **chat channel**. Being added to the team adds you to the channel,
   with its full history. Leaving the team removes it. See Flow 3b.
3. The member list shows whose calendar is **connected**, and whose availability Pimon can't
   check yet.

## Flow 3b: Chatting with the team (built)

1. **Chat** in the sidebar lists your team channels and your direct messages and groups, newest
   first, with unread counts.
2. Open **#Dev Team** and write. Everyone in the team sees it live, with typing and online dots.
3. Message one person from the **People** page (message icon) or **New message**. Pick several
   people for a group.
4. Drop or paste files into the conversation. Teammates open them from the message or the
   **Files** tab.
5. **Find a time** in a conversation opens Pimon with "find a time for a meeting with these
   people" filled in.

Details and rules: [14_TEAM_CHAT.md](14_TEAM_CHAT.md).

---

## Flow 4: Scheduling a team meeting with Pimon

> "Set up 30 minutes with Suraj and Raj tomorrow about the API design."

| # | Who | What happens |
|---|---|---|
| 1 | Pimon | Reads the request: people = Suraj, Raj; when = tomorrow; 30 min; topic = API design |
| 2 | Pimon → API | `find_people("Suraj")`, `find_people("Raj")`. If two people are called Suraj, Pimon asks which one. If nobody matches, it asks for an email |
| 3 | Pimon → API | `check_availability` for the organiser and both attendees, tomorrow, in the organiser's timezone |
| 4 | API (code) | Computes common free slots inside everyone's working hours and ranks them (see [06](06_PIMON_AGENT_AND_TOOLS.md#scheduling-logic)) |
| 5 | Pimon | "11:00, 2:30 pm and 4:00 pm work for everyone. 2:30 pm has the fewest back-to-backs." |
| 6 | Organiser | Picks a slot, or says "2:30 is fine". Can attach documents now or later |
| 7 | Pimon | Drafts the title and agenda, then shows a **confirmation card**: title, time, attendees, documents, video room link |
| 8 | Organiser | Clicks **Send invites** |
| 9 | API | Re-checks availability. Creates the event on the organiser's calendar with the attendees, so the provider emails the invites. Saves the meeting |
| 10 | Pimon | "Booked for tomorrow 2:30–3:00 pm. Suraj and Raj have the invite." It only says this after the provider confirms |

**Edge cases**

| Situation | What Pimon does |
|---|---|
| An attendee's calendar isn't connected | "Raj's calendar isn't connected, so I can't see when he's free. Book anyway and let him accept or decline?" |
| No common slot | Offers the nearest alternatives (another day, or without one optional person) |
| The slot gets taken between proposal and confirmation | The re-check fails. Pimon says so and offers the next best slots |
| Provider error or timeout | Says the meeting was **not** confirmed. Retrying never creates a duplicate (idempotency) |
| Different timezones | Each person sees times in their own timezone. Everything is stored in UTC |

## Flow 5: Interview with an external candidate

> "Schedule an interview with rahul@gmail.com tomorrow afternoon, 45 minutes, with Priya.
> Here's his resume."

1. Pimon resolves **Priya** (member) and **rahul@gmail.com** (external, availability unknown).
2. It checks the organiser's and Priya's calendars and proposes slots.
3. The confirmation card lists the resume as **Team only**.
4. On confirm: the event is created and Rahul gets a normal calendar invite with the Skedula
   **guest join link**.
5. In the meeting, the interviewers use the **private Pimon panel** for questions about the resume.
   Rahul sees only the shared chat and documents marked **All attendees**.

## Flow 6: Rescheduling and cancelling

- "Move tomorrow's API meeting to 4 pm": Pimon checks the new time, shows a confirmation, then
  updates the event. The provider sends the update to attendees.
- "Cancel the API meeting": Pimon shows a confirmation with stronger wording (it notifies
  everyone), then cancels.

---

## Flow 7: Attaching documents

- **When scheduling:** drop files into Pimon chat ("attach these to the meeting"), or attach them
  on the confirmation card.
- **Later:** on the meeting page, use **Add documents**.
- Each document has a visibility setting: **Team only** (default) or **All attendees**.
- After upload the document shows "Preparing…" while it is indexed, then "Ready for Pimon".

## Flow 8: Joining the meeting

| Who | How |
|---|---|
| Member | Opens the event's Skedula link, or Home → **Join** on the meeting card. Already signed in |
| External guest | Opens the guest link from the invite, enters a display name, and joins with no account. The link only works for that meeting, from 15 minutes before the start until it ends |

The room has video and audio (LiveKit), the **shared meeting chat**, the **private Pimon panel**,
the agenda and the documents the person is allowed to see. Full rules are in
[07_MEETING_ROOM_AND_CHAT.md](07_MEETING_ROOM_AND_CHAT.md).

## Flow 9: During the meeting

- People chat normally. Pimon stays quiet until someone writes **@Pimon** or uses **Ask Pimon**.
- **Shared** question: everyone sees the answer. It only uses documents everyone in the room may
  see.
- **Private** question: only the asker sees it. It uses everything the asker may see.
- Answers include their sources ("Project_Plan.pdf, p. 3").

## Flow 10: After the meeting (v1)

- The meeting page keeps the chat, the documents and any notes typed during the meeting.
- "@Pimon summarise our notes" turns typed notes into decisions and action items, as a draft.
- Summaries from audio transcription come in version 2.
