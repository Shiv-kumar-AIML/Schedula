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
