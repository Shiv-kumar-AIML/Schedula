# Skedula AI service (Pimon)

Internal FastAPI service that runs Pimon: conversations, the agent loop, prompts and tools.
Only the API gateway calls it. It has no public port in staging or production.

```bash
cp .env.example .env      # INTERNAL_SERVICE_KEY must match api/.env
uv sync
uv run python -m app.main # http://127.0.0.1:4053, /docs in development
uv run pytest             # offline suite
uv run ruff check . && uv run ruff format --check .
```

Start with [docs/README.md](docs/README.md).
