"""Domain exceptions mapped to safe HTTP responses in middleware/error_handler.py."""


class DatabaseUnavailableError(Exception):
    """The asyncpg pool is not available (database down or not yet connected)."""


class NotFoundError(Exception):
    """A record does not exist for the acting user — also used for other users' records,
    so existence is never leaked across tenants."""


class LLMUnavailableError(Exception):
    """The LLM provider is not configured or could not be reached."""
