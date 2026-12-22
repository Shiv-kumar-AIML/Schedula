import express from 'express';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { authLimiter } from '../../middleware/rateLimiters';
import { startSession } from '../../services/SessionService';
import { announceJoin } from '../../services/EmployeeService';
import { recordAuditEvent } from '../../services/AuditEventService';
import { InvitationError, acceptInvitation, autoJoinByDomain } from '../../services/InvitationService';
import { OAUTH_COOKIE, readFlow, startFlow, upsertUserFromProfile } from '../../services/oauth/OAuthService';
import { type ProviderSlug, exchangeCode, isProviderConfigured, providerConfig } from '../../services/oauth/providers';

// Sign in with Google / Microsoft (docs/02_USER_FLOWS.md flow 1, docs/05_INTEGRATIONS.md).
// These are top-level browser navigations, not XHR: every outcome is a redirect to the web app.

const router = express.Router();

const webUrl = (path: string) => `${(process.env.PUBLIC_WEB_URL || 'http://localhost:4051').replace(/\/+$/, '')}${path}`;

const oauthCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  // Lax: the provider's redirect back is a top-level GET, which Lax cookies accompany.
  sameSite: 'lax' as const,
  path: '/api/app/auth',
});

// Invite tokens are base64url, 43 chars; anything else is ignored rather than carried along.
const startQuerySchema = z.object({ invite: z.string().regex(/^[A-Za-z0-9_-]{20,128}$/).optional() });

const start = (slug: ProviderSlug) => (req: Request, res: Response) => {
  if (!isProviderConfigured(slug)) return res.redirect(webUrl(`/sign-in?error=${slug}_not_configured`));
  const query = startQuerySchema.safeParse(req.query);
  const flow = startFlow(providerConfig(slug), query.success ? (query.data.invite ?? null) : null);
  res.cookie(OAUTH_COOKIE, flow.cookie, { ...oauthCookieOptions(), maxAge: flow.maxAgeMs });
  return res.redirect(flow.url);
};

const callback = (slug: ProviderSlug) => async (req: Request, res: Response) => {
  const flow = readFlow(req.cookies?.[OAUTH_COOKIE], slug, req.query.state);
  res.clearCookie(OAUTH_COOKIE, oauthCookieOptions());

  // State mismatch / expired / missing cookie: possible CSRF or a stale tab — never continue.
  if (!flow) return res.redirect(webUrl('/sign-in?error=session_expired'));
  const inviteRedirect = (code: string) => webUrl(flow.invite ? `/invite/${flow.invite}?error=${code}` : `/sign-in?error=${code}`);
  if (typeof req.query.error === 'string') return res.redirect(inviteRedirect('consent_denied'));
  if (typeof req.query.code !== 'string' || !req.query.code) return res.redirect(inviteRedirect('sign_in_failed'));

  const config = providerConfig(slug);
  try {
    const tokens = await exchangeCode(config, req.query.code, flow.codeVerifier);
    const profile = await config.fetchProfile(tokens.accessToken);
    if (!profile.providerAccountId || !profile.email || !profile.emailVerified) {
      return res.redirect(inviteRedirect('email_not_verified'));
    }

    const result = await prisma.$transaction(async (tx) => {
      const user = await upsertUserFromProfile(tx, config, profile, tokens);
      if (!user.isActive) return { user, organizationId: null, disabled: true, joined: false };

      if (flow.invite) {
        const organizationId = await acceptInvitation(tx, flow.invite, user);
        return { user, organizationId, disabled: false, joined: true };
      }
      const membership = await tx.organizationMembership.findFirst({
        where: { userId: user.id, isActive: true, organization: { isActive: true } },
        orderBy: { createdAt: 'asc' },
        select: { organizationId: true },
      });
      const organizationId = membership?.organizationId ?? (await autoJoinByDomain(tx, user));
      return { user, organizationId, disabled: false, joined: !membership && !!organizationId };
    });

    if (result.disabled) return res.redirect(webUrl('/sign-in?error=account_disabled'));

    await startSession(res, result.user.id, result.organizationId);
    if (result.joined && result.organizationId) {
      req.user = { id: result.user.id, organizationId: result.organizationId, role: 'MEMBER', source: 'manual' };
      await recordAuditEvent(req, { action: 'member.joined', entityType: 'User', entityId: result.user.id, metadata: { via: flow.invite ? 'invite' : 'domain' } });
      void announceJoin(result.organizationId, result.user.id);
    }
    // Someone who just joined goes through the three welcome steps first (they can skip them).
    return res.redirect(webUrl(!result.organizationId ? '/onboarding' : result.joined ? '/app/welcome' : '/app'));
  } catch (error) {
    if (error instanceof InvitationError) return res.redirect(inviteRedirect(error.code.toLowerCase()));
    console.error(`OAuth callback failed (${slug}):`, error instanceof Error ? error.message : error);
    return res.redirect(inviteRedirect('sign_in_failed'));
  }
};

/**
 * @swagger
 * /api/app/auth/google:
 *   get:
 *     summary: Start "Continue with Google" (redirects to Google). Optional ?invite=<token>
 *       accepts that invite after sign-in.
 *     tags: [Auth]
 *     responses:
 *       302: { description: Redirect to Google's consent screen }
 */
router.get('/google', authLimiter, start('google'));

/**
 * @swagger
 * /api/app/auth/google/callback:
 *   get:
 *     summary: Google's redirect back. Verifies state + PKCE, signs the user in and redirects
 *       to the web app (/app, /onboarding, or /sign-in?error=…).
 *     tags: [Auth]
 *     responses:
 *       302: { description: Redirect to the web app }
 */
router.get('/google/callback', callback('google'));

/**
 * @swagger
 * /api/app/auth/microsoft:
 *   get:
 *     summary: Start "Continue with Microsoft" (redirects to Microsoft). Optional ?invite=<token>.
 *     tags: [Auth]
 *     responses:
 *       302: { description: Redirect to Microsoft's sign-in }
 */
router.get('/microsoft', authLimiter, start('microsoft'));

/**
 * @swagger
 * /api/app/auth/microsoft/callback:
 *   get:
 *     summary: Microsoft's redirect back. Same handling as Google's.
 *     tags: [Auth]
 *     responses:
 *       302: { description: Redirect to the web app }
 */
router.get('/microsoft/callback', callback('microsoft'));

export default router;
