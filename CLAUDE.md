# Skedula — project rules

Product: **Skedula**. AI assistant: **Pimon**. Scope, flows, the tool catalogue, the roadmap and
decisions live in [`docs/`](docs/README.md). Read the relevant document before building a
feature, and update it in the same change. These rules describe how the code is built. Keep this
file current: when a new convention is agreed, add it here.

# Architecture rules

- **Three separate services.** `api/` (Express + Prisma), `ai-service/` (FastAPI) and `web/`
  (React + Vite) stay separate. Don't merge them, and don't let `web/` call `ai-service` directly.
- **The API owns all business data and the schema.** `ai-service` never queries business tables.
  It reads and writes only `ai_conversations` and `ai_messages` over asyncpg. Every team, person,
  meeting or task Pimon touches goes through `BusinessClient` → `/api/app/*`.
- **Pimon never bypasses permissions.** The internal key only proves the caller is ai-service.
  `authenticateUser` (`api/src/middleware/auth.ts`) re-checks an active membership for the
  `X-User-Id` / `X-Organization-Id` pair on every request, exactly as it does for a browser.
  New routes get the same middleware. Never add an "internal-only shortcut" route. With the
  internal key the API allows only reads plus `POST /approvals` (and the two POST searches,
  `/calendar/availability|slots`) — `PIMON_WRITE_ALLOWLIST` in `middleware/auth.ts`. Don't widen it;
  API tests that write use `sessionHeaders()`, not `pimonHeaders()`.
- **Tenant scoping everywhere.** Every query on organization-owned data filters by
  `req.user.organizationId` (API) or the `Actor` (ai-service). An id from another organization
  reads as **404**, never 403, so ids can't be probed.
- **Follow existing patterns.** Before adding a module, copy the shape of the nearest existing one:
  a route file plus `services/<Name>Service.ts` in the API, `tools/<module>_tools.py` plus a
  registry entry and a planner category in ai-service, and a page plus `types/` in web.
- **Modular monolith first.** Don't split services further until there's a measured reason.
- **Realtime is push-only.** Socket.IO runs on the API process (`api/src/realtime/socket.ts`).
  Every write goes through a REST route (validated, access-checked, saved) and then calls
  `emitToUsers(org, recipients, event, payload)`. Recipients are computed at send time from
  current membership; never add per-conversation socket rooms or accept data writes over the
  socket. New event types are documented in `docs/14_TEAM_CHAT.md` and `web/src/lib/socket.ts`.
- **Redis is shared state, never the source of truth** (`api/src/lib/redis.ts`, blueprint §9).
  Anything that must be the same on every API instance (rate limits, socket fan-out, locks,
  job queues) goes through Redis; sessions, approvals and idempotency stay in Postgres. Code
  must still work with `REDIS_URL` unset (single instance, tests). Presence is read from the
  sockets (`fetchSockets()`), never counted. Background work is a job in `api/src/jobs/`:
  idempotent, safe to run twice or on two instances, registered with a fixed scheduler id.
- **A workspace is locked to its company email domain** (`Organization.emailDomain`, D23). Every
  way into a workspace (invites, links, auto-join, workspace creation) goes through
  `workspaceDomainFor` / `emailAllowedIn` in `services/InvitationService.ts`.

# Service-to-service contract

- API → ai-service: `services/AiServiceClient.ts` only. Headers: `X-Internal-Service-Key`,
  `X-User-Id`, `X-Organization-Id`, `X-Request-ID`, always taken from `req.user`, never from the
  client.
- Any value interpolated into an ai-service URL is validated first (zod `.uuid()`) and wrapped in
  `encodeURIComponent`.
- ai-service `/internal/*` routes depend on `verify_internal_key` + `get_actor`. They never accept
  a user or organization id in the path, query or body (`extra="forbid"` on request models).
- ai-service → API: `BusinessClient` only. Writes send `X-Idempotency-Key`, scoped to
  conversation + turn (`api/src/middleware/idempotency.ts` replays them).
- Compare the internal key in constant time only: `isValidInternalServiceKey()` in the API and
  `hmac.compare_digest` in ai-service. Never use `===`.
- Streaming: ai-service emits SSE `data: {json}` frames (`user_message`, `content`, `tool_start`,
  `tool_end`, `approval_required`, `reset`, `done`, `error`). The API prepends `conversation_id` and pipes the rest.
  Document any new frame type in `web/src/types/pimon.ts`.

# Pimon rules

- **Tools are narrow and typed.** Each tool has a Pydantic args model (the model's JSON is
  untrusted), an `ActionLevel`, a planner category and a progress label. Never add a generic
  "run query" or "call any endpoint" tool.
- **Action levels** (`ai-service/app/agent/policies.py`): READ and DRAFT run freely. CHANGE and
  SENSITIVE need approval: such a tool declares an `approval_action`, its handler only BUILDS the
  operation, and the loop proposes it via `POST /approvals` (the person confirms in the app; the
  internal key can never approve). A CHANGE tool without an `approval_action` is refused. New
  approvable actions are registered in `api/src/services/ApprovalService.ts` (HR ones in
  `HrApprovalActions.ts`, shape in `approvalTypes.ts`): `validate` parses with the SAME zod schema
  as the manual route (`services/hrSchemas.ts`) and checks the requester's own role; `describe`
  writes the card in code; a secret made on Confirm goes in `reveal`, never in `resultText`. Don't
  lower a tool's level to get around this.
- **Checks in code, not prose** (after ai-tradesman's ask gate). `agent/reply_gate.py` checks every
  final reply once per turn: a promise without the action tool, "added/on your calendar" while a
  proposal waits for Confirm, or a quoted internal note → one more round; a second untrue draft is
  replaced by a reply written in code (`honest_replacement`: the proposal's summary, the API's own
  reason when it refused the action, or "nothing has been changed yet"). Only a call that really created a proposal counts as acting, the
  done-claim check runs even when no action tool was offered, and a tool not offered this round
  is never executed. For a regular member (D38), HR/manager tools aren't offered; the turn's
  system prompt names that work (`ROLE_NOTE`), a call to such a tool is refused with "HR or your
  manager does this", and a reply offering it is caught (`ROLE_NUDGE` → `ROLE_REPLY`). An all-day
  calendar block needs the user to ask for a whole day (`ALL_DAY_NOT_ASKED`). Tool results steer with `next_step`
  (e.g. someone not in the workspace: say so once, carry on without them), repeated lookups in a
  turn return the earlier answer (`ToolContext.seen`), and a time is only proposed when the user
  gave or picked one (`time_was_given`), or left it to Pimon ("find a time and book it") and it is a
  slot `find_meeting_slots` just returned (`ctx.found_times`). When a measured failure repeats, add a check here rather
  than another prompt sentence.
- **Truthfulness.** Pimon never says something happened unless a tool confirmed it. It states
  what exists from tool results in the current turn, not from chat history.
- **Model-facing text uses placeholders** (`<team name>`, `<person>`), never realistic example
  names.
- **Deterministic code for critical logic.** Dates and timezones, permissions, scheduling
  constraints and validation live in code, not in prompts.
- Keep the tool set per turn narrow (`agent/tool_planner.py`). Add keywords for new categories.
  The same keywords drive `requires_lookup`, which forces a tool call on the first round for
  people, team and scheduling questions. Don't rely on the prompt alone for factual lookups.
- **E2E before moving on:** with the stack running, `cd e2e && npm run cleanup && npm run all`
  (see `e2e/README.md`). Add checks to these suites for every new flow.

# Backend API rules

- Every new `/api/app` endpoint has Swagger JSDoc (`@swagger`, same style as `routes/app/teams.ts`)
  and jest tests in `api/tests/`.
- Validate every body, query and param with zod, and return `{ message, errors? }` on 400.
- Mount business routers in `routes/app/index.ts` behind `authenticateUser`. Use
  `requireRole(...)` for role gates. Only onboarding routes (create a workspace, accept an invite,
  switch workspace, `/auth/me`) use `authenticateIdentity`, which allows a session with no
  workspace and never accepts the internal key.
- **A regular member does only their own work (D38).** Anything that is HR's or a manager's job is
  gated in three places: the API (`requireRole` / service checks), the web app (hide the control —
  `PEOPLE_ADMIN_ROLES`, `MANAGER_ROLES`) and Pimon (`Tool.roles`). New features follow the role
  table in `docs/10_SECURITY_AND_PRIVACY.md`.
- Team permissions go through `canManageTeam` (`services/TeamService.ts`): workspace managers, or
  that team's leads. Only `TEAM_CREATOR_ROLES` create teams. Don't re-derive them in a route.
- People operations (employees, joining links, company structure) are gated by
  `PEOPLE_ADMIN_ROLES` (owner, admin, HR) in `services/EmployeeService.ts`. Personal details
  (`EmployeePersonal`) are returned only to the person themselves and people admins — never in a
  list, never to Pimon. Every way into a workspace calls `ensureEmployeeProfile` (D34). Details
  someone enters themselves (company join link, D37) carry `needsReview` until HR confirms them.
- Task rules (who may give, see, edit, finish or cancel a task) live only in
  `services/TaskService.ts`; routes and Pimon's `TaskApprovalActions.ts` call them (D36).
- Leave rules are the company's data (`LeaveType`), never constants in code (D40). Counting and
  every check live in `services/LeaveService.ts` (`countLeave`, `quoteLeave`); the Apply preview,
  the route and Pimon's `leave.apply` all use the same quote. Balances are only ledger rows.
- A meeting is a `CalendarEntry` of kind MEETING (D42); its rules (who sees it, RSVP, agenda, the
  room's opening window, ending) live only in `services/MeetingService.ts`. A LiveKit token is
  minted only there (one person, one room `skedula-<id>`, 10 min; the API creates the room — LiveKit's `auto_create` is off; people taken off a live meeting are removed from its room); the webhook is trusted only after
  `WebhookReceiver` checks its signature. Guests (D43) reach only `/api/app/guest/:token` (public,
  per-IP limit): the room while LIVE, under the organiser's name for them — never chat or data. Meetings must keep working with `LIVEKIT_*` unset.
- Pimon in a meeting (D44, `docs/08`) answers only from sources the API chose: documents are read
  by ai-service (bytes in, passages out — it stores nothing), passages live in
  `MeetingDocumentChunk`, and `MeetingAskService.searchPassages` searches only that meeting's READY
  passages (full-text always; vectors only with `EMBEDDING_MODEL`). Citations are checked in code
  (`meeting_answer.py`). Guests never see documents or Pimon. Must keep working with no embedding model.
- **Conflicts (D45):** who can't make a time is decided only in `services/ConflictService.ts` — the dialog,
  `POST/PUT /calendar/entries` (409 `CONFLICT` until every clash is in `acceptedConflicts`, or `urgent`),
  Pimon's card and calls all use it. It returns times, never what someone is busy with or which leave.
- **Calls (D46):** a call is a meeting row with `instant = true` (`services/CallService.ts`), never a second
  kind of room. It rings only free people unless urgent, and there is one open call per chat (unique
  index). Must keep working with `LIVEKIT_*` unset (503 `VIDEO_OFF`).
- **@Pimon in chat (D47):** `services/PimonChatService.ts` posts and fills in a `PIMON` message whose author
  is the person who asked; only they can confirm its card. ai-service offers only `CHAT_TOOLS`
  (`agent/tool_planner.py`) there: never add a tool whose result is private to the asker or HR's.
- A change someone should hear about writes a `Notification` through `notify()`
  (`services/NotificationService.ts`), which also pushes it. A new kind is added to
  `NOTIFICATION_KINDS` in the same change (label, `roles`, `required` if it asks the person to
  act), so it appears in Settings → Notifications and respects what people switched off.
- Sign-in is Google/Microsoft OAuth (`routes/app/oauth.ts`: PKCE + signed state cookie). Provider
  tokens are stored only through `encryptSecret`. Email/password exists only behind
  `ALLOW_PASSWORD_LOGIN` (development) and must stay off in production.
- Consequential actions call `recordAuditEvent(req, …)`. It records `source` = manual or pimon.
- Per-user rate limiters (`middleware/rateLimiters.ts`) on anything that costs per call (LLM,
  email, uploads).
- Files: stored only through `services/StorageService.ts` (keys generated server-side), the
  type detected from the bytes (`utils/fileType.ts`, allow-list; never SVG/HTML), and served
  only by an authenticated route that re-checks access on every request — never a public URL.
- Passwords: bcrypt. Refresh tokens: only their sha256 is stored (`utils/sessionToken.ts`). Login
  never reveals whether an email exists.

# Database rules

- Every schema change gets a migration: `npx prisma migrate dev --name <name>`. **Never use
  `prisma db push`.**
- Every new table has `createdAt @default(now())` and `updatedAt @updatedAt`.
- Organization-owned tables have `organizationId` and an index that starts with it.
- **No cross-company references, enforced by the database** (D33, `docs/15_HR_DATA_MODEL.md`). In a
  new organization-owned table, every reference to another organization-owned row is a composite
  foreign key that includes `organizationId` (target has `@@unique([organizationId, id])`), and a
  reference to a person is `(organizationId, userId)` → `OrganizationMembership`. Composite
  references use `onDelete: NoAction`; HR records end by status, not deletion. Rules Prisma can't
  express (CHECK, EXCLUDE, case-insensitive unique) go in the migration SQL by hand, then
  `prisma migrate diff --from-schema-datasource … --to-schema-datamodel …` must show no drift.
- The host `api/.env` points at a Postgres on localhost:5432, not the Docker one. Apply
  migrations to the app's database with `docker exec skedula_api_local npx prisma migrate deploy`.
- Tables ai-service reads use snake_case `@map`/`@@map` (see `AiConversation`).

# Frontend rules

- UI components come from shadcn/ui (Base UI flavour, `web/src/components/ui/`). Add new ones with
  the shadcn CLI. No other component libraries.
- **Design direction: "Glass" (D30), from the design PDF** (`docs/design/schedula-design.html`,
  rendered in `Schedula-SaaS-design.pdf`). Light and dark, with a toggle (`lib/theme.ts`,
  `components/shared/ThemeToggle.tsx`; follows the system until the person picks; `index.html`
  applies it before first paint). A fixed indigo/violet/cyan aurora behind everything
  (`--aurora`), frosted translucent surfaces, 1px hairline borders, Inter. Brand indigo (`brand`)
  for actions and your own messages; primary buttons and the logo use the indigo→violet gradient
  (`bg-brand-gradient`); amber (`rose`, text `rose-text`) only for "Needs your OK" and "Soon";
  `mint` = success/online. When a screen and the design differ, the design wins.
- **Screen layouts follow the design PDF** (D29): build each page's structure from its screen
  there. Unbuilt modules stay in the sidebar with a "Soon" tag.
- **Surfaces.** Cards, tiles and dialogs are `.bento`/`.panel` (card glass, `var(--shadow-1)`,
  backdrop blur); popovers and menus `var(--shadow-2)`. Home and team cards use the tinted tiles
  `.tile-1`…`.tile-4` — never name a class `block-*` (Tailwind v4). Pressable things lift slightly
  on hover (`.bento-press`, built into `<Button>`). No solid offset "block" shadows
  (`shadow-[0_Npx_0_…]`) — that was the old Desk look. Unread counts are `brand-soft`/`brand-text`.
- **Pimon is a character** (D31, `components/pimon/orb/`): a 3D jelly-glass bubble with a face
  (eyes, smile, pink cheeks), two small hands and two feet — the owner's reference image. It is the
  brand's one big visual. Always render it through `LazyOrb` in a **square** box, so three.js stays
  out of the main bundle and there is a still CSS fallback for no-WebGL. Body shading is
  `pimonShader.ts`; colour and motion per state come from `moods.ts` (map Pimon's state to a
  mood, don't add ad-hoc colours). Small repeated ones (chat avatars) use `<LazyOrb still>`: no WebGL. It waves hello when it appears, when pointed at and when a
  task is `done`; otherwise it only breathes, blinks and rocks while searching.
- **Text sizes (D49):** `text-2xs` 13px (labels, times) is the smallest, `text-xs` 14px, `text-sm` 15px
  (body), base 16px; set in `index.css`. No arbitrary `text-[Npx]` (only initials inside small avatars).
- **Touch sizes (D49):** on a touch screen buttons, tabs and icon buttons are at least 36px, main ones
  44px (`pointer-coarse:` in `ui/button.tsx`, `ui/tabs.tsx`). Don't shrink them on a page.
- **Phone bar (D49):** the five daily places sit at the bottom of the screen on a phone (`onPhoneBar` in
  `lib/navigation.ts`; hidden inside a chat and the video room). Keep it at five.
- **Plain words (D49):** people read "company" (never workspace), "team chat" (never channel), "invite
  link" (never joining link). One short sentence per hint, buttons start with a verb, no ALL-CAPS labels.
  This covers API messages and Pimon's cards too. Code, routes and table names keep their old names.
- A grid that is one column on a phone says `grid-cols-1`, or a long line makes its card wider than the page.
- **Motion:** only one orchestrated moment per page (the landing hero demo). Elsewhere, animate only
  in response to the user or Pimon's state. No fade-up on every section and no hover bounce on
  every card. Every animation must respect `prefers-reduced-motion`.
- Routes: `/` is the landing page, `/sign-in` and `/sign-up` are auth, and the app lives under
  `/app/*`. Pages are lazy-loaded in `App.tsx`.
- Don't show invented data in the app (no fake calendar days or inboxes). Before an integration
  exists, the empty state says what will appear and why.
- All API calls go through `web/src/lib/api.ts` (cookies, CSRF, single-flight refresh). The only
  raw `fetch` is the Pimon stream in `store/usePimonStore.ts`. The realtime connection lives
  only in `lib/socket.ts`, is opened once by `components/chat/ChatRealtime.tsx`, and feeds
  `store/useChatStore.ts` (chat) and `store/useNotificationStore.ts` (the bell).
- Pages under `/app` remount when the workspace changes (`<Outlet key={organization.id}>` in
  `DashboardLayout`), so a page may load its data once on mount.
- A browser holds one sign-in (cookies are shared by its tabs). `AuthContext` keeps every tab on
  the same person and workspace: a change is broadcast (`BroadcastChannel 'skedula-auth'`) and
  re-checked when a tab becomes visible; a tab showing someone else reloads. Never cache the
  signed-in user anywhere else.
- The video room (`pages/MeetingRoom.tsx`) uses `livekit-client` directly with our shadcn
  components — no `@livekit/components-react` (one component library). It stays a lazy chunk.
- After `npx shadcn add …`, check the generated files: imports must use `@/lib/utils` (the CLI
  once pulled in an unrelated npm package called `cn`), and Base UI marks state with
  `data-orientation=…`, `data-active` etc. — Tailwind variants must match those attributes.
- A `<Button render={<Link/>}>` or `render={<a/>}` needs `nativeButton={false}`.
- Settings live in `/app/settings/:section` (`docs/17_SETTINGS.md`); a new setting goes in a
  section from `lib/settingsSections.ts` (with `roles` for company ones), not on a module's own
  page. Closing a workspace deactivates it (`isActive = false`) and never deletes data.
- Sidebar and routes come from `lib/navigation.ts`. Unbuilt modules use `comingSoon` and render
  `<ComingSoon>`. Items have a `group`: the working day first, then Company, then Settings (D48).
- Forms validate before submit, and a field's error clears as soon as the user edits it
  (`components/shared/FormField.tsx`).
- Layouts work at phone width.

# Process rules

- Run each service's checks before calling work done (see README "Tests"). CI runs the same.
- Build one complete, tested vertical slice before widening scope (blueprint §11).
