import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { isValidInternalServiceKey } from '../utils/internalServiceKey';

// Long enough to absorb an immediate retry after a lost response, short enough that a
// later, genuinely separate identical action isn't deduplicated.
const IDEMPOTENCY_TTL_MS = 10 * 60 * 1000;

/** Responses worth replaying: the request was decided (done, or refused for a lasting reason). */
export const isReplayable = (status: number) => status < 500 && status !== 429 && status !== 401 && status !== 408;

/**
 * Replay protection for Pimon's writes: when ai-service sends `X-Idempotency-Key`, a
 * retried request with the SAME key gets the ORIGINAL stored response instead of running
 * the write twice (e.g. a booked meeting whose response was lost to a network error).
 *
 * Only the internal-service-key channel uses it — a person clicking "Save" has no automatic
 * retry. Mounted before per-route auth, so it reads the acting identity from the same
 * headers authenticateUser does.
 */
export const idempotency = async (req: Request, res: Response, next: NextFunction) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();

  const userId = req.headers['x-user-id'];
  const organizationId = req.headers['x-organization-id'];
  const idempotencyKey = req.headers['x-idempotency-key'];
  if (
    !isValidInternalServiceKey(req.headers['x-internal-service-key']) ||
    typeof userId !== 'string' ||
    typeof organizationId !== 'string' ||
    typeof idempotencyKey !== 'string' ||
    !idempotencyKey
  ) {
    return next();
  }

  try {
    const requestHash = crypto
      .createHash('sha256')
      .update(`${req.method}:${req.originalUrl}:${JSON.stringify(req.body || {})}`)
      .digest('hex');

    const existing = await prisma.idempotencyKey.findUnique({ where: { id: idempotencyKey } });
    if (existing && existing.expiresAt > new Date()) {
      if (existing.userId !== userId || existing.organizationId !== organizationId || existing.requestHash !== requestHash) {
        return res.status(409).json({ message: 'Idempotency key was already used for a different request' });
      }
      return res.status(existing.responseStatus).json(existing.responseBody);
    }

    // Store the real handler's response BEFORE sending it, so an immediate retry can't race
    // past an uncommitted record. A storage failure never fails the primary response.
    const originalJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      // A transient failure (5xx, rate limit, auth) is not an answer to replay: the retry the
      // key exists for must be able to run the request again.
      if (!isReplayable(res.statusCode)) return originalJson(body);
      const record = {
        userId,
        organizationId,
        requestHash,
        responseStatus: res.statusCode,
        responseBody: (body ?? null) as object,
        expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS),
      };
      prisma.idempotencyKey
        // An expired record under the same key is replaced, not kept.
        .upsert({ where: { id: idempotencyKey }, create: { id: idempotencyKey, ...record }, update: record })
        .catch((err) => console.error('Failed to persist idempotency key (non-fatal):', err))
        .then(() => originalJson(body));
      return res;
    }) as Response['json'];

    next();
  } catch (error) {
    console.error('Idempotency middleware error (failing open):', error);
    next();
  }
};
