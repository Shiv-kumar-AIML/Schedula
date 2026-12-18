import { Redis, type RedisOptions } from 'ioredis';

// Redis (docs/00_BLUEPRINT.md §9): shared state for more than one API instance — rate-limit
// counters, the Socket.IO adapter, presence, job queues and short locks. It is a cache/queue:
// losing it loses no business data (sessions, approvals and idempotency stay in Postgres).
//
// REDIS_URL unset = single-instance mode: everything falls back to in-process memory. That is
// what the offline test suite uses. Production with 2+ instances must set it.

let client: Redis | null | undefined;

export const redisEnabled = () => Boolean(process.env.REDIS_URL) && process.env.NODE_ENV !== 'test';

const baseOptions = (): RedisOptions => ({
  // While Redis is down a command is retried twice across reconnects, then fails (callers
  // decide: rate limits fail open, locks fall back) instead of hanging a request.
  maxRetriesPerRequest: 2,
  connectTimeout: 5_000,
});

const attachLogging = (redis: Redis, label: string) => {
  let lastError = 0;
  redis.on('error', (error) => {
    // A down Redis emits an error per reconnect attempt; log at most every 30 s.
    if (Date.now() - lastError > 30_000) console.error(`Redis (${label}) error:`, error.message);
    lastError = Date.now();
  });
  return redis;
};

/** The shared command connection, or null in single-instance mode. */
export const getRedis = (): Redis | null => {
  if (client !== undefined) return client;
  client = redisEnabled() ? attachLogging(new Redis(process.env.REDIS_URL!, baseOptions()), 'main') : null;
  return client;
};

/**
 * A new connection for blocking or subscriber use (Socket.IO pub/sub, BullMQ workers), which
 * can't share the command connection. BullMQ requires maxRetriesPerRequest: null.
 */
export const newRedisConnection = (label: string, options: RedisOptions = {}): Redis => {
  if (!redisEnabled()) throw new Error('REDIS_URL is not set');
  return attachLogging(new Redis(process.env.REDIS_URL!, { ...baseOptions(), ...options }), label);
};

/**
 * A short cross-instance lock (SET NX PX). Returns a release function, or null when another
 * holder has it. In single-instance mode it always succeeds — callers keep their in-process
 * single-flight for that case.
 */
export const tryLock = async (key: string, ttlMs: number): Promise<(() => Promise<void>) | null> => {
  const redis = getRedis();
  if (!redis) return async () => undefined;
  const token = `${process.pid}:${Math.random().toString(36).slice(2)}`;
  const ok = await redis.set(key, token, 'PX', ttlMs, 'NX');
  if (ok !== 'OK') return null;
  // Only delete the lock if it is still ours (it may have expired and been taken).
  return async () => {
    await redis
      .eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, key, token)
      .catch(() => undefined);
  };
};

export const closeRedis = async () => {
  if (client) await client.quit().catch(() => undefined);
  client = undefined;
};
