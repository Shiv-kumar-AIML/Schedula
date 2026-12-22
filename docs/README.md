# Skedula documentation

Skedula is a team workspace where **Pimon**, the AI assistant, schedules meetings by checking
everyone's calendar, hosts meetings in its own video room, and answers questions in the meeting
from the documents attached to it.

These docs are for everyone building Skedula. They cover what we are building and why, how it
fits together, and what gets built next. Each document says, where it matters, whether something
is **Built** (in the code today) or **Planned**.

| # | Document | Read it when you need to know… |
|---|---|---|
| 00 | [Master blueprint](00_BLUEPRINT.md) | the whole system on one page: requirements, business model, architecture, OOP design, DB schema & maintenance, Redis, every API, security, workflows, build plan, open decisions |
| 01 | [Product scope](01_PRODUCT_SCOPE.md) | what Skedula is, who it's for, what is in and out of scope |
| 02 | [User flows](02_USER_FLOWS.md) | step by step: sign-in, team, scheduling, interview, meeting room |
| 03 | [Architecture](03_ARCHITECTURE.md) | the services, how they talk, realtime, video, storage |
| 04 | [Data model](04_DATA_MODEL.md) | every table, existing and planned |
| 05 | [Integrations](05_INTEGRATIONS.md) | Google, Microsoft, LiveKit, LLM (NVIDIA NIM): setup, scopes, limits, measured speed |
| 06 | [Pimon: agent and tools](06_PIMON_AGENT_AND_TOOLS.md) | how Pimon thinks, every tool, scheduling logic, approvals |
| 07 | [Meeting room and chat](07_MEETING_ROOM_AND_CHAT.md) | video room, shared vs private chat, concurrent questions |
| 08 | [Documents and answers](08_DOCUMENTS_AND_RAG.md) | upload, indexing, visibility, how Pimon answers with sources |
| 09 | [API reference](09_API_REFERENCE.md) | every endpoint, built and planned |
| 10 | [Security and privacy](10_SECURITY_AND_PRIVACY.md) | tenancy, permissions, tokens, guests, retention |
| 11 | [Roadmap](11_ROADMAP.md) | build order, acceptance criteria, current status, blockers |
| 12 | [Decisions](12_DECISIONS.md) | what was decided, when and why; open questions |
| 13 | [Local development](13_LOCAL_DEVELOPMENT.md) | running everything, env variables, tests |
| 14 | [Team chat](14_TEAM_CHAT.md) | team channels, direct messages, groups, files, realtime |
| 16 | [Tasks](16_TASKS.md) | give work, finish it, who's told; Pimon's task tools |
| 17 | [Settings](17_SETTINGS.md) | you (profile, hours, notifications, devices) and the company by role; ownership, closing |
| 18 | [Leave](18_LEAVE.md) | each company's own leave rules (credits, probation, sandwich, limits, holidays), balances, approvals; Pimon's leave tools |
| 15 | [HR data model](15_HR_DATA_MODEL.md) | company isolation, employees & org tree, joining link, tasks, leave ledger, policies, holidays |

Related:
- [`../CLAUDE.md`](../CLAUDE.md) has the coding rules every change follows.
- [`../ai-service/docs/`](../ai-service/docs/) is a deeper reference for the ai-service internals.
- The product blueprint is the original long-form vision. Where it disagrees with these docs,
  the decisions in [12](12_DECISIONS.md) win.

**Keep these docs current.** A change in scope, flow or design updates the matching document in
the same PR, and a new decision gets a row in [12_DECISIONS.md](12_DECISIONS.md).
