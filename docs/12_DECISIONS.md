# 12 · Decisions

What was decided, when, and why. Add a row whenever a decision changes the scope, the flow or the
architecture. Don't rewrite old rows: mark them **Superseded** and add a new one.

| # | Date | Decision | Why | Status |
|---|---|---|---|---|
| D1 | 2026-10-24 | Product is **Skedula**. The assistant is **Pimon** (the blueprint called it Zangetsu) | Owner's choice | Active |
| D2 | 2026-10-24 | Three separate services, `api` (Express + Prisma), `ai-service` (FastAPI) and `web`, following the ai-tradesman structure | Proven layout in the team. Clear ownership of data vs AI | Active |
| D3 | 2026-10-24 | ai-service owns no business data. All of Pimon's reads and writes go through the API as the acting user | Pimon can never exceed the user's permissions | Active |
| D4 | 2026-10-24 | Web stays on **React + Vite** (not Next.js), with three.js/R3F and Framer Motion | Same animation quality, faster dev loop. The app is behind sign-in, so server rendering adds little | Active |
| D5 | 2026-10-24 | **Dark design**: ink base, violet/blue/cyan accents, rare ember. Bricolage Grotesque + Hanken Grotesk. 3D Pimon orb as the signature visual | Owner's brief: premium, interactive, not a generic dashboard | **Superseded by D25** |
| D6 | 2026-10-24 | Separate ports from ai-tradesman (api 4050, web 4051, ai-service 4053) | Both projects run on the same machine | Active |
| D7 | 2026-10-27 | Scope is narrowed to: Google/Microsoft sign-in → team → Pimon scheduling with availability → documents on meetings → Pimon in the meeting | Owner's description of the product. Projects/Tasks/Knowledge postponed | Active |
| D8 | 2026-10-27 | **Sign-in with Google or Microsoft only.** Email/password removed | Scheduling needs a connected calendar anyway, so one step does both | Active |
| D9 | 2026-10-27 | **Calendar only, no Gmail/Outlook mail reading** | Restricted Google scopes need a paid security assessment. Scheduling doesn't need mail | Active |
| D10 | 2026-10-27 | **Our own video room first** (LiveKit), not a companion page next to Meet/Teams, and not a bot in their calls | Pimon lives inside the meeting. Full control. Version 2 voice and transcription build on it | Active |
| D11 | 2026-10-27 | In-meeting chat = **one shared chat** (Pimon answers only when @mentioned) + **one private Pimon panel per person** | Shared answers help everyone. Private questions (e.g. about a candidate's resume) stay private | Active |
| D12 | 2026-10-27 | Concurrent questions run **in parallel, each its own turn**, threaded under its question. Limits: 3 per meeting, 1 open per person, 30-second dedupe. Actions take a per-meeting lock and need the asker's approval | Fast and clear answers with bounded cost. No mixed-up responses | Active |
| D13 | 2026-10-27 | Shared-chat answers use only documents **everyone present** may see. Private answers use what **the asker** may see. Enforced in the search query | Guests must never see team-only documents | Active |
| D14 | 2026-10-27 | Defaults (proposed and accepted without changes): workspace join **by invite link**, domain auto-join optional and off; document visibility **Team only**; **any member** can schedule | Safe defaults that can be changed in settings | Active, revisit if needed |
| D15 | 2026-10-27 | Meetings are created on the **organiser's** calendar. That provider sends the invites to everyone | Works across Google and Microsoft without extra integrations | Active |
| D16 | 2026-10-27 | Slot finding is **deterministic code**, not the LLM | Correctness. Timezones and working hours must be exact | Active |
| D18 | 2026-10-27 | LLM is **NVIDIA NIM `nvidia/nemotron-3.5-lightning-30b-a3b`** via the OpenAI-compatible API, with **thinking off** | Owner's choice. Measured 0.4–0.7 s to first token, and tool calling works. Thinking adds about 6 s per reply | Active |
| D19 | 2026-10-27 | **Workspace = the whole company; teams = small groups inside it, like chat groups.** One person can be in many teams. **Any member can create a team** and becomes its lead. Leads (and workspace managers) manage it. Anyone can leave | Owner's model of how companies work. Teams are lightweight, not an admin-only structure | Active |
| D20 | 2026-10-27 | Email/password sign-in stays **only behind `ALLOW_PASSWORD_LOGIN=true`** (development) until Google/Microsoft credentials exist. Off in `.env.example` and production | Keeps development unblocked without weakening D8 | Active, remove when OAuth is live |
| D21 | 2026-10-27 | Invites: **email invites are single-use for that address**; **link invites** work for anyone for 7 days. Only token hashes are stored. Only the owner can invite admins. An invite never demotes an existing member | Simple sharing (a link in a chat group) with safe defaults | Active |
| D22 | 2026-10-27 | Questions about people, teams or scheduling **force a tool call** on the first round (`tool_choice: required`), and name search returns only exact matches when they exist | E2E found Pimon inventing a team lead's name on a follow-up, and merging "Raj" with "Suraj". Prompt rules alone didn't stop either; code does (24/24 across repeated runs) | Active |
| D23 | 2026-11-19 | **A workspace belongs to one company email domain.** It is created with a company address and only accounts on that domain can join (email invite, link, auto-join). Personal addresses can't create one (`ALLOW_PERSONAL_EMAIL_WORKSPACES` for development only). Existing workspaces were locked to their owner's domain; ones owned by a personal address stay unlocked (legacy) | Owner's requirement: everyone added to a company uses the company's mail | Active |
| D24 | 2026-11-19 | **Team chat is in scope now**, before calendar and meetings: one channel per team (membership follows the team), direct messages, groups, files, reactions. Writes are REST; Socket.IO on the API only pushes. RAG over team files waits for phase 4 | Owner's priority: "chat now, RAG and meetings later". Push-only sockets keep one validated write path | Active |
| D25 | 2026-11-19 | **New look: "Bento Blue"** — light mode (white cards, ink outlines, offset shadows, coloured tiles) and dark mode "Soft tint" (slate cards, faint tints, muted coloured shadows), with a toggle that follows the system by default. One brand blue; Archivo typeface; the 3D orb kept, recoloured blue. Chosen from 15 directions in a side-by-side preview | Owner didn't like the dark-only violet look; wanted something trending, attractive and user-friendly, in both modes | Active |
| D17 | 2026-10-27 | Changes (create, reschedule, attach) need an **approval click**. Cancel is SENSITIVE (stronger wording). Only a person can approve, never the internal key | Nothing is sent or changed without a human yes | Active |

## Open questions

| # | Question | Default until decided |
|---|---|---|
| Q1 | LiveKit Cloud or self-hosted for production? | Cloud for development and early production |
| Q2 | Pricing, plans, limits per workspace? | None (free during development) |
| Q3 | Can a person belong to several workspaces at once (e.g. a consultant)? | Data model allows it. The UI shows a workspace switcher only when they have more than one |
| Q4 | Should members be able to schedule with people in **other** Skedula workspaces as colleagues (with availability), rather than as guests? | No, they're treated as external guests |
| Q5 | Default working hours when a user hasn't set them? | 09:00–18:00 Mon–Fri in their timezone |
| Q6 | Does a meeting with only external guests (no other members) still allow team-only documents in the shared chat? | No. Shared chat follows "everyone present" |
