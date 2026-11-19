import crypto from 'crypto';

// Single source of truth for validating the X-Internal-Service-Key header ai-service sends.
// Every place that trusts that header (auth, CSRF bypass, idempotency) must go through this
// helper so the comparison is always constant-time — a plain `===` leaks how many leading
// characters matched through response timing.
export const isValidInternalServiceKey = (provided: unknown): boolean => {
  const expected = process.env.INTERNAL_SERVICE_KEY;
  if (!expected || typeof provided !== 'string' || !provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
