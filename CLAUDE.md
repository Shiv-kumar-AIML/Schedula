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
  New routes get the same middleware. Never add an "internal-only shortcut" route.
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
  `tool_end`, `reset`, `done`, `error`). The API prepends `conversation_id` and pipes the rest.
  Document any new frame type in `web/src/types/pimon.ts`.

# Pimon rules

- **Tools are narrow and typed.** Each tool has a Pydantic args model (the model's JSON is
  untrusted), an `ActionLevel`, a planner category and a progress label. Never add a generic
  "run query" or "call any endpoint" tool.
- **Action levels** (`ai-service/app/agent/policies.py`): READ and DRAFT run freely. CHANGE and
  SENSITIVE need approval: such a tool declares an `approval_action`, its handler only BUILDS the
  operation, and the loop proposes it via `POST /approvals` (the person confirms in the app; the
  internal key can never approve). A CHANGE tool without an `approval_action` is refused. New
  approvable actions are registered in `api/src/services/ApprovalService.ts`. Don't lower a
  tool's level to get around this.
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
- Team permissions go through `canManageTeam` (`services/TeamService.ts`): workspace managers, or
  that team's leads. Don't re-derive them in a route.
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
- Tables ai-service reads use snake_case `@map`/`@@map` (see `AiConversation`).

# Frontend rules

- UI components come from shadcn/ui (Base UI flavour, `web/src/components/ui/`). Add new ones with
  the shadcn CLI. No other component libraries.
- **Design direction (decided 2026-11-19, D26): "Desk"** — the owner's portfolio palette. Light
  and dark, with a toggle (`lib/theme.ts`, `components/shared/ThemeToggle.tsx`; follows the system
  until the person picks; `index.html` applies it before first paint). Light: cream paper, wood
  orange, teal. Dark: a warm room at night (dark wood, lamplight, no navy). Teal (`brand`) for
  actions and your own messages; wood (`rose`, text on it `rose-ink`) for unread counts and warm
  highlights; `mint` = success/online. Typeface: Archivo — never the portfolio's pixel font.
- **Block ("voxel") language, two strengths ("Desk Pro").** Hero objects — primary buttons,
  Home and team cards, landing cards, dialogs — are bold: ink outline on a solid side (`.bento`,
  `border-ink-edge`, `var(--ink-pop)`). Everything dense — lists, chat, inputs, menus, outline
  buttons — is calm: thin soft outline (`.panel`, `border-[1.5px] border-edge`, `var(--pop)`).
  Pressable things rise on hover and sink on click (`.bento-press`, built into `<Button>`). Home
  and team cards use tiles `.tile-1`…`.tile-4` — never name a class `block-*` (Tailwind v4).
  Unread counts are teal (`bg-brand`); wood is for small warm highlights only.
- Colours come only from the tokens in `web/src/index.css` (`brand`, `brand-soft`, `brand-text`,
  `mint`, `rose`, `rose-ink`, `sky`, `edge`, `ink-edge`, `scrim` + the shadcn set), defined for both modes. No hex values in
  components; check every new screen in light **and** dark.
- **The Pimon orb** (`components/pimon/orb/`) is the brand's one big visual. Always render it
  through `LazyOrb`, so three.js stays out of the main bundle and there is a still fallback for
  no-WebGL. Its colour and motion come from `moods.ts` (teal family, wood rim when drafting). Map Pimon's state to a mood,
  and don't add ad-hoc colours. `ring` adds the orbit ring (landing, sign-in) in a 4:3 box.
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
  `store/useChatStore.ts`.
- After `npx shadcn add …`, check the generated files: imports must use `@/lib/utils` (the CLI
  once pulled in an unrelated npm package called `cn`), and Base UI marks state with
  `data-orientation=…`, `data-active` etc. — Tailwind variants must match those attributes.
- A `<Button render={<Link/>}>` or `render={<a/>}` needs `nativeButton={false}`.
- Sidebar and routes come from `lib/navigation.ts`. Unbuilt modules use `comingSoon` and render
  `<ComingSoon>`.
- Forms validate before submit, and a field's error clears as soon as the user edits it
  (`components/shared/FormField.tsx`).
- Layouts work at phone width.

# Process rules

- Run each service's checks before calling work done (see README "Tests"). CI runs the same.
- Build one complete, tested vertical slice before widening scope (blueprint §11).
