# Overview

```
app/
├── main.py                 FastAPI factory + lifespan (DB pool, shared HTTP client)
├── api/
│   ├── dependencies.py     service providers (overridden in tests)
│   └── routes/             health, internal (ping), conversations
├── core/
│   ├── config.py           Settings (env / .env)
│   ├── security.py         verify_internal_key, get_actor → Actor(user_id, organization_id)
│   ├── logging.py          request-id aware logging
│   └── exceptions.py
├── db/connection.py        asyncpg pool (ai_* tables only)
├── middleware/             X-Request-ID propagation, safe error bodies
├── schemas/                Pydantic request/response models
├── repositories/           SQL for ai_conversations / ai_messages, always scoped to the Actor
├── services/
│   ├── business_client.py  the ONLY way to reach business data (calls the API as the user)
│   ├── llm_client.py       provider adapter (OpenAI today)
│   ├── agent_service.py    the model ↔ tools loop
│   ├── generation_service.py  one chat turn: persist, run agent, persist, stream
│   └── conversation_service.py
├── agent/
│   ├── policies.py         ActionLevel + approval rule
│   └── tool_planner.py     picks the narrow tool set for a turn
├── tools/                  base contract, registry, <module>_tools.py
└── prompts/system.py       Pimon's system prompt
```

## One chat turn

1. Browser → `POST /api/app/ai/chat/stream` (API). The API authenticates the user, validates
   the input and creates a conversation if needed.
2. API → `POST /internal/conversations/{id}/generate/stream` with the internal key + acting user.
3. `GenerationService` checks that the conversation belongs to the Actor, saves the user message
   and loads recent history.
4. `AgentService`:
   - reads `/api/app/auth/me` through `BusinessClient` and builds the system prompt (name, role,
     organization, timezone, current local time);
   - selects tools, then loops: the model calls tools → arguments are validated → the action
     level is enforced → `BusinessClient` calls the API as the user → results go back to the model;
   - streams the final answer.
5. Tool-call rows and the final reply are saved. Frames flow back through the API to the browser.
   If the browser disconnects, the turn still finishes and the reply is saved.

If the LLM or API is unavailable, the turn ends with an honest fallback reply, which is also saved,
instead of an invented answer.
