# End-to-end checks

These run against a **running** local stack: api on 4050, web on 4051 and ai-service on 4053,
with `ALLOW_PASSWORD_LOGIN=true`. They create users and workspaces on `@skedula.test` only, and
`npm run cleanup` removes them. Your own accounts are never touched.

```bash
cd e2e && npm install        # first time (Playwright drives the system Google Chrome)
npm run cleanup && npm run all
npm run cleanup
```

| Suite | What it proves |
|---|---|
| `api.mjs` | Sign-in, CSRF, refresh rotation, logout, onboarding, invites (link, email, revoke, reuse), roles and owner protection, teams as groups (leads, leave, cross-workspace 404), removal and return, workspace switching, Pimon over the API (tenant isolation), service-key checks, our side of Google OAuth |
| `pimon.mjs [runs]` | Pimon's truthfulness with the real model, repeated: real teams via tools, follow-ups looked up (no invented names), exact name matching, never claims a booking, Hinglish, unknown people, a company question answered from the employee records |
| `ui.cjs` | Every page on desktop and phone (not wider than the screen, no text under 13px, no button or tab under 36px on touch, no JS errors), the phone's bottom bar, messaging a colleague from People, dev sign-in, teams, people, invite validation, team chat, Pimon chat with tool chips, phone menu, sign out |
| `chat.mjs` | Company-domain lock (personal email, outside invites, forwarded links), team channels, live push over Socket.IO, unread/read, typing, replies, reactions, edit/delete rights, history paging, files (type by content, cross-company 404), direct messages, groups, losing access when removed from a team, socket refuses strangers and other websites |
| `hr.mjs` | HR onboarding: company setup (offices, departments, loops, settings), add employee + joining link (domain, duplicates, case-insensitive IDs), resend/cancel, the link's welcome preview, someone else can't use it, joining lands in the team, single use, notifications, personal-detail privacy, reporting loops, and another company seeing none of it |
| `settings.mjs` | Settings: notification preferences (a task given to you can't be silenced; a silenced kind isn't saved), signed-in devices (list, sign one or all others out, someone else can't), HR renames the company (never an email), a member can't, ownership transfer (owner only), closing (owner only, exact name) and members losing access at once |
| `leave.mjs` | Leave: per-company leave types and rules (duplicate codes, limit pairs), balances (monthly/quarterly/up-front credits, carry-forward, ledger, idempotent reads, who may see), counting (weekends, holidays, half days, sandwich incl. back-to-back), probation, balance, per-month limit, apply/approve/decline/cancel with reversal, notifications, no-approval and unlimited types, HR adjustments, Pimon's `leave.apply` card, the owner confirming their real joining date (once; `/auth/me` shows the work anniversary), and another company seeing none of it |
| `meetings.mjs` | Meetings (D42): upcoming/past lists, answering an invite from the list, the meeting page, RSVP (organiser told), agenda (organiser only), the meeting chat and its members following the invite, the video-room ticket (who, which room, 10 minutes, opens 15 min before), going live and the others told, a forged LiveKit webhook refused, ending it, another company getting 404 — then in Chrome with a fake camera and mic: the pages on desktop and phone, two people seeing each other's video, the room chat, someone taken off a live meeting removed from the room, a guest invited from the meeting page joining by link with no account (and removed again), and End for everyone. Guest rules over the API too: organiser only, the link shown once, waiting until live, a ticket for that room only, removed → 404, ended → 410, nothing else opens. Pimon in the meeting (D44, live LLM): documents added by an attendee and read to READY, unreadable/renamed files refused, outsiders 404, download; answers from the document with checked `[n]` sources, private vs shared, a duplicate shared question reusing the answer, a Hinglish question, the agenda as a source, "don't say" instead of guessing, a document's injected instruction not obeyed, a removed document no longer used — and in Chrome the Ask Pimon and Documents cards and the room's Pimon tab. Needs the `livekit` container. `SKIP_BROWSER=1` runs only the API part |
| `together.mjs [conflicts\|calls\|pimon\|ui]` | Working together (D45–D47), four parts at once, each with its own company. Conflicts: who is busy and when but never with what, suggestions that really are free, 409 until accepted, urgent over other plans. Calls: who rings and who doesn't, joining the same call, urgent, a ticket only for people in it, ending, the cards. @Pimon (live LLM): a booking card with the conflict on it, only the asker confirms, an emergency → an urgent call, answers from the meeting's document in its chat, a follow-up by reply. In Chrome: the dialog's conflict, late conflict and urgent paths, a phone ringing and declining, two people meeting in an urgent room, Pimon's card seen by others |
| `tasks.mjs` | Tasks: who may give whom work (owner, a manager to direct reports, a lead to team members, anyone to themself), assign/done/comment/cancel notifications, who can see, edit, finish or cancel, team tasks (the person must be in the team; leads are told), and another company seeing none of it |
| `scale.mjs` | Two API instances behind one Redis (start `api-2` first: `docker compose -f docker-compose.local.yml --profile scale up -d api-2`): a session works on both, presence and live messages cross instances, one rate-limit budget, offline only when the last tab anywhere closes |

`hr`, `chat` and `settings` use fixed company names: after an interrupted run, run cleanup first.
Suites that make their own company (`together`, `meetings`, `calendar`, `tasks`, `leave`) can run at the
same time.

Run them after each phase before moving on. `api.mjs` expects a clean slate (run cleanup first).

The suites sign in many times. With the production default (`AUTH_RATE_LIMIT_MAX=20` per 15
minutes) the sign-in limiter answers 429 part-way through. That's the limiter working. Local
`api/.env` uses 100. With Redis the counters are shared and survive an api restart; to reset
them: `docker exec skedula_redis_local sh -c 'redis-cli -a "$REDIS_PASSWORD" --no-auth-warning --scan --pattern "rl:*" | xargs -r redis-cli -a "$REDIS_PASSWORD" --no-auth-warning del'`.
