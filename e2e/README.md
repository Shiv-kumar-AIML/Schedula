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
| `pimon.mjs [runs]` | Pimon's truthfulness with the real model, repeated: real teams via tools, follow-ups looked up (no invented names), exact name matching, never claims a booking, Hinglish, unknown people |
| `ui.cjs` | Every page on desktop and phone (no sideways scroll, no JS errors), dev sign-in, teams, people, invite validation, team chat, Pimon chat with tool chips, phone menu, sign out |
| `chat.mjs` | Company-domain lock (personal email, outside invites, forwarded links), team channels, live push over Socket.IO, unread/read, typing, replies, reactions, edit/delete rights, history paging, files (type by content, cross-company 404), direct messages, groups, losing access when removed from a team, socket refuses strangers and other websites |

Run them after each phase before moving on. `api.mjs` expects a clean slate (run cleanup first).

The suites sign in many times. With the production default (`AUTH_RATE_LIMIT_MAX=20` per 15
minutes) the sign-in limiter answers 429 part-way through. That's the limiter working. Local
`api/.env` uses 100.
