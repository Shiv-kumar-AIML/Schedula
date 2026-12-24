import rateLimit, { ipKeyGenerator, type Options } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import type { Request } from 'express';
import { getRedis } from '../lib/redis';

const envInt = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

// Per-user limiters go AFTER authenticateUser (they key on req.user.id); an unauthenticated
// request falls back to its IP.
const perUserKey = (req: Request) => req.user?.id ?? ipKeyGenerator(req.ip ?? '');

// With REDIS_URL the counters live in Redis (`rl:<name>:<key>`), so every API instance shares
// one budget per user. Without it they are per process (single-instance mode, tests).
// If Redis is briefly unreachable the request is let through (passOnStoreError) — a limiter
// outage must not take the product down.
const limiter = (name: string, options: Partial<Options>) => {
  const redis = getRedis();
  return rateLimit({
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    ...options,
    ...(redis
      ? {
          store: new RedisStore({
            prefix: `rl:${name}:`,
            sendCommand: (command: string, ...args: string[]) => redis.call(command, ...args) as Promise<number>,
          }),
          passOnStoreError: true,
        }
      : {}),
  });
};

// Every Pimon message is one or more paid LLM calls.
export const pimonChatLimiter = limiter('pimon', {
  windowMs: envInt('PIMON_CHAT_RATE_LIMIT_WINDOW_MS', 10 * 60 * 1000),
  limit: envInt('PIMON_CHAT_RATE_LIMIT_MAX', 60),
  keyGenerator: perUserKey,
  message: { message: 'You are sending messages to Pimon too quickly. Please wait a moment and try again.' },
});

export const authLimiter = limiter('auth', {
  windowMs: 15 * 60 * 1000,
  limit: envInt('AUTH_RATE_LIMIT_MAX', 20),
  message: { message: 'Too many attempts. Please try again later.' },
});

// Chat writes (send, edit, react, start a conversation): generous for humans, a wall for scripts.
export const chatMessageLimiter = limiter('chat', {
  windowMs: 60 * 1000,
  limit: envInt('CHAT_MESSAGE_RATE_LIMIT_MAX', 120),
  keyGenerator: perUserKey,
  message: { message: 'You are sending messages too quickly. Wait a moment and try again.' },
});

// Every upload costs disk and bandwidth.
export const chatUploadLimiter = limiter('upload', {
  windowMs: 10 * 60 * 1000,
  limit: envInt('CHAT_UPLOAD_RATE_LIMIT_MAX', 60),
  keyGenerator: perUserKey,
  message: { message: 'Too many uploads. Wait a few minutes and try again.' },
});

// Calendar reads call Google/Microsoft for every person in the request.
export const calendarLimiter = limiter('calendar', {
  windowMs: 10 * 60 * 1000,
  limit: envInt('CALENDAR_RATE_LIMIT_MAX', 120),
  keyGenerator: perUserKey,
  message: { message: 'Too many calendar lookups. Wait a few minutes and try again.' },
});

// "Who can't make it?" is asked again as the person edits a meeting's time and people.
export const conflictLimiter = limiter('conflicts', {
  windowMs: 10 * 60 * 1000,
  limit: envInt('CONFLICT_RATE_LIMIT_MAX', 300),
  keyGenerator: perUserKey,
  message: { message: 'Too many availability checks. Wait a moment and try again.' },
});

// Calls ring other people's screens: enough to try again, not enough to pester.
export const callLimiter = limiter('call', {
  windowMs: 5 * 60 * 1000,
  limit: envInt('CALL_RATE_LIMIT_MAX', 20),
  keyGenerator: perUserKey,
  message: { message: 'Too many calls in a row. Wait a few minutes and try again.' },
});

// "@Pimon" in a chat costs LLM calls, but the chat message itself always goes through: over the
// limit the request continues with res.locals.pimonLimited and Pimon answers in one fixed line.
// `mentions` says whether this request asks Pimon (the caller knows; this file doesn't).
export const pimonMentionLimiter = (mentions: (req: Request) => boolean) =>
  limiter('pimon-chat', {
    windowMs: envInt('PIMON_CHAT_RATE_LIMIT_WINDOW_MS', 10 * 60 * 1000),
    limit: envInt('PIMON_MENTION_RATE_LIMIT_MAX', 30),
    keyGenerator: perUserKey,
    skip: (req) => !mentions(req as Request),
    handler: (_req, res, next) => {
      res.locals.pimonLimited = true;
      next();
    },
  });

// Public meeting-guest links (D43): per IP, so a token can't be guessed at speed.
export const guestLimiter = limiter('guest', {
  windowMs: 10 * 60 * 1000,
  limit: envInt('GUEST_RATE_LIMIT_MAX', 60),
  message: { message: 'Too many tries. Wait a few minutes and try again.' },
});
