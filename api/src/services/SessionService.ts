import type { Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { deviceLabelFrom } from '../utils/deviceLabel';
import {
  REFRESH_COOKIE,
  REFRESH_TTL_MS,
  generateSessionToken,
  hashSessionToken,
  setAuthCookies,
  signAccessToken,
} from '../utils/sessionToken';

// Starts a session for one user in one organization: a stored (hashed) refresh token plus
// a short-lived access JWT naming that organization, both as httpOnly cookies.
// organizationId = null while the user has no workspace yet; the session then only reaches
// onboarding routes (authenticateIdentity), and is re-issued once they create or join one.
export const startSession = async (res: Response, userId: string, organizationId: string | null): Promise<void> => {
  const { raw, hash } = generateSessionToken();
  await prisma.userSession.create({
    data: {
      userId,
      organizationId,
      tokenHash: hash,
      expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
      deviceLabel: deviceLabelFrom(res.req?.headers['user-agent']),
    },
  });
  setAuthCookies(res, signAccessToken({ sub: userId, org: organizationId }), raw);
};

// Points the CURRENT session at another workspace (after creating or joining one, or the
// workspace switcher) and re-issues the access token. The refresh token stays the same.
export const switchSessionOrganization = async (
  req: Request,
  res: Response,
  userId: string,
  // null = no workspace (their last one was closed): the session then reaches onboarding only.
  organizationId: string | null,
): Promise<void> => {
  const raw = req.cookies?.[REFRESH_COOKIE];
  const session =
    typeof raw === 'string' && raw ? await prisma.userSession.findUnique({ where: { tokenHash: hashSessionToken(raw) } }) : null;
  if (!session || session.userId !== userId) {
    await startSession(res, userId, organizationId);
    return;
  }
  await prisma.userSession.update({ where: { id: session.id }, data: { organizationId } });
  setAuthCookies(res, signAccessToken({ sub: userId, org: organizationId }), raw as string);
};

/** The id of the session this request's refresh cookie belongs to (null if none). */
export const currentSessionId = async (req: Request, userId: string): Promise<string | null> => {
  const raw = req.cookies?.[REFRESH_COOKIE];
  if (typeof raw !== 'string' || !raw) return null;
  const session = await prisma.userSession.findUnique({ where: { tokenHash: hashSessionToken(raw) }, select: { id: true, userId: true } });
  return session && session.userId === userId ? session.id : null;
};
