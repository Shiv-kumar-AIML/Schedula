import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import type { Request } from 'express';

const envInt = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

// Per-user limiters go AFTER authenticateUser (they key on req.user.id); an unauthenticated
// request falls back to its IP.
const perUserKey = (req: Request) => req.user?.id ?? ipKeyGenerator(req.ip ?? '');

// Every Pimon message is one or more paid LLM calls.
export const pimonChatLimiter = rateLimit({
  windowMs: envInt('PIMON_CHAT_RATE_LIMIT_WINDOW_MS', 10 * 60 * 1000),
  limit: envInt('PIMON_CHAT_RATE_LIMIT_MAX', 60),
  keyGenerator: perUserKey,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'You are sending messages to Pimon too quickly. Please wait a moment and try again.' },
});

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: envInt('AUTH_RATE_LIMIT_MAX', 20),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many attempts. Please try again later.' },
});

// Chat writes (send, edit, react, start a conversation): generous for humans, a wall for scripts.
export const chatMessageLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: envInt('CHAT_MESSAGE_RATE_LIMIT_MAX', 120),
  keyGenerator: perUserKey,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'You are sending messages too quickly. Wait a moment and try again.' },
});

// Every upload costs disk and bandwidth.
export const chatUploadLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: envInt('CHAT_UPLOAD_RATE_LIMIT_MAX', 60),
  keyGenerator: perUserKey,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many uploads. Wait a few minutes and try again.' },
});

// Calendar reads call Google/Microsoft for every person in the request.
export const calendarLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: envInt('CALENDAR_RATE_LIMIT_MAX', 120),
  keyGenerator: perUserKey,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many calendar lookups. Wait a few minutes and try again.' },
});
