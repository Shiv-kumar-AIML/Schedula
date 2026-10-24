import type { Response } from 'express';
import { prisma } from '../lib/prisma';
import { REFRESH_TTL_MS, generateSessionToken, setAuthCookies, signAccessToken } from '../utils/sessionToken';

// Starts a session for one user in one organization: a stored (hashed) refresh token plus
// a short-lived access JWT naming that organization, both as httpOnly cookies.
export const startSession = async (res: Response, userId: string, organizationId: string): Promise<void> => {
  const { raw, hash } = generateSessionToken();
  await prisma.userSession.create({
    data: { userId, organizationId, tokenHash: hash, expiresAt: new Date(Date.now() + REFRESH_TTL_MS) },
  });
  setAuthCookies(res, signAccessToken({ sub: userId, org: organizationId }), raw);
};
