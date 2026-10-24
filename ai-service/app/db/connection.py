"""PostgreSQL connection pool (asyncpg).

ai-service reads/writes only the ai_conversations / ai_messages tables. Their schema is
owned by the API's Prisma migrations — never create or alter tables from here.
"""

import asyncpg

from app.core.config import get_settings
from app.core.exceptions import DatabaseUnavailableError
from app.core.logging import get_logger

logger = get_logger(__name__)

_db_pool: asyncpg.Pool | None = None


async def init_db_pool() -> asyncpg.Pool | None:
    """Create the pool. A database that is down at startup leaves the service running in a
    degraded state (health ok, readiness 503) instead of crashing it."""
    global _db_pool
    try:
        _db_pool = await asyncpg.create_pool(
            dsn=get_settings().DATABASE_URL.get_secret_value(),
            min_size=1,
            max_size=10,
            command_timeout=10.0,
            timeout=5.0,
        )
        logger.info("Database connection pool initialized.")
    except Exception as exc:
        logger.warning("Database connection failed at startup (%s); running degraded.", type(exc).__name__)
    return _db_pool


async def close_db_pool() -> None:
    global _db_pool
    if _db_pool is not None:
        await _db_pool.close()
        _db_pool = None


async def get_pool() -> asyncpg.Pool:
    """The live pool, reconnecting lazily if startup could not connect."""
    if _db_pool is None and await init_db_pool() is None:
        raise DatabaseUnavailableError("Database is unavailable")
    assert _db_pool is not None
    return _db_pool


async def check_database_ready() -> bool:
    try:
        pool = await get_pool()
        async with pool.acquire(timeout=3.0) as conn:
            return bool(await conn.fetchval("SELECT 1") == 1)
    except Exception:
        return False
