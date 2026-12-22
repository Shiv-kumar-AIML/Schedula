import { myWorkAnniversary } from '../../services/AnniversaryService';
import express from 'express';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import type { NextFunction, Request, Response } from 'express';
import { authenticateIdentity, authenticateUser } from '../../middleware/auth';
import { isValidInternalServiceKey } from '../../utils/internalServiceKey';
import { isProviderConfigured } from '../../services/oauth/providers';
import { PERSONAL_EMAIL_WORKSPACE_MESSAGE, pendingInvitationsFor, workspaceDomainFor } from '../../services/InvitationService';
import { authLimiter } from '../../middleware/rateLimiters';
import { createOrganizationWithOwner, isValidTimeZone } from '../../services/OrganizationService';
import { currentSessionId, startSession, switchSessionOrganization } from '../../services/SessionService';
import {
  REFRESH_COOKIE,
  clearAuthCookies,
  generateSessionToken,
  hashSessionToken,
  setAuthCookies,
  signAccessToken,
} from '../../utils/sessionToken';

const router = express.Router();

const BCRYPT_ROUNDS = 12;
// Compared against when the email has no account, so login timing never reveals which
// emails are registered.
const DUMMY_HASH = bcrypt.hashSync('skedula-timing-equaliser', BCRYPT_ROUNDS);

const timezoneSchema = z.string().max(64).refine(isValidTimeZone, 'Invalid timezone');

// Email/password is a DEVELOPMENT fallback only (until Google/Microsoft credentials exist).
// Product sign-in is Google or Microsoft — docs/12_DECISIONS.md D8.
export const passwordLoginAllowed = () => process.env.ALLOW_PASSWORD_LOGIN === 'true';
const requirePasswordLogin = (_req: Request, res: Response, next: NextFunction) =>
  passwordLoginAllowed() ? next() : res.status(404).json({ message: 'Not found' });

const registerSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required').max(80),
  lastName: z.string().trim().max(80).optional().default(''),
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(254),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  // Optional: signing up from a joining link creates only the account (no workspace of their own);
  // the link then puts them in the company.
  organizationName: z.string().trim().min(2, 'Organization name is required').max(120).refine((v) => !v.includes('@'), 'Use your company’s name (like Shiva Roots), not an email address.').optional(),
  timezone: timezoneSchema.optional().default('UTC'),
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(128),
  organizationId: z.string().uuid().optional(),
});

/**
 * @swagger
 * /api/app/auth/register:
 *   post:
 *     summary: DEV ONLY (ALLOW_PASSWORD_LOGIN=true) — sign up with a password, creating a workspace
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [firstName, email, password]
 *             properties:
 *               firstName: { type: string }
 *               lastName: { type: string }
 *               email: { type: string, format: email }
 *               password: { type: string, minLength: 8 }
 *               organizationName: { type: string }
 *               timezone: { type: string, example: Asia/Kolkata }
 *     responses:
 *       201: { description: Registered and signed in }
 *       400: { description: Validation error }
 *       409: { description: Email already registered }
 */
router.post('/register', requirePasswordLogin, authLimiter, async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  const { firstName, lastName, email, password, organizationName, timezone } = parsed.data;

  try {
    const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (existing) return res.status(409).json({ message: 'An account with this email already exists.' });
    const passwordHashForJoin = organizationName ? null : await bcrypt.hash(password, BCRYPT_ROUNDS);
    if (passwordHashForJoin) {
      // Joining someone else's company: just the account, then the invite page takes over.
      const user = await prisma.user.create({ data: { email, passwordHash: passwordHashForJoin, firstName, lastName, timezone } });
      await startSession(res, user.id, null);
      return res.status(201).json({ userId: user.id, organizationId: null });
    }
    // Same rule as POST /organizations: a workspace belongs to a company email domain.
    const lock = workspaceDomainFor(email);
    if (!lock.allowed) return res.status(400).json({ message: PERSONAL_EMAIL_WORKSPACE_MESSAGE, code: 'PERSONAL_EMAIL' });

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const { user, organization } = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({ data: { email, passwordHash, firstName, lastName, timezone } });
      const organization = await createOrganizationWithOwner(tx, { name: organizationName!, timezone, ownerUserId: user.id, emailDomain: lock.domain });
      return { user, organization };
    });

    await startSession(res, user.id, organization.id);
    return res.status(201).json({ userId: user.id, organizationId: organization.id });
  } catch (error) {
    console.error('Error in POST /api/app/auth/register:', error);
    return res.status(500).json({ message: 'Failed to create account' });
  }
});

/**
 * @swagger
 * /api/app/auth/login:
 *   post:
 *     summary: DEV ONLY (ALLOW_PASSWORD_LOGIN=true) — password sign-in. No workspace yet → onboarding session
 *     tags: [Auth]
 *     responses:
 *       200: { description: Signed in }
 *       401: { description: Wrong email or password }
 *       403: { description: No active organization membership }
 */
router.post('/login', requirePasswordLogin, authLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  const { email, password, organizationId } = parsed.data;

  try {
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true, passwordHash: true, isActive: true } });
    const passwordOk = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !user.passwordHash || !passwordOk || !user.isActive) {
      return res.status(401).json({ message: 'Incorrect email or password.' });
    }

    const membership = await prisma.organizationMembership.findFirst({
      where: { userId: user.id, isActive: true, organization: { isActive: true }, ...(organizationId ? { organizationId } : {}) },
      orderBy: { createdAt: 'asc' },
      select: { organizationId: true },
    });
    // No workspace → an onboarding session (create or join one next).
    await startSession(res, user.id, membership?.organizationId ?? null);
    return res.json({ userId: user.id, organizationId: membership?.organizationId ?? null });
  } catch (error) {
    console.error('Error in POST /api/app/auth/login:', error);
    return res.status(500).json({ message: 'Failed to sign in' });
  }
});

/**
 * @swagger
 * /api/app/auth/refresh:
 *   post:
 *     summary: Rotate the refresh token and issue a new access token
 *     tags: [Auth]
 *     responses:
 *       200: { description: Refreshed }
 *       401: { description: Missing, expired or revoked session }
 */
router.post('/refresh', async (req, res) => {
  const raw = req.cookies?.[REFRESH_COOKIE];
  if (typeof raw !== 'string' || !raw) return res.status(401).json({ message: 'Unauthorized' });

  try {
    const oldHash = hashSessionToken(raw);
    const session = await prisma.userSession.findUnique({ where: { tokenHash: oldHash } });
    // An unknown token is usually a refresh that lost a race (another tab, or a retry after a lost
    // response) — the winner has already set fresh cookies, so these must not be cleared here.
    if (!session) return res.status(401).json({ message: 'Unauthorized' });
    if (session.expiresAt <= new Date()) {
      await prisma.userSession.delete({ where: { id: session.id } });
      clearAuthCookies(res);
      return res.status(401).json({ message: 'Unauthorized' });
    }

    // Rotate: the old refresh token stops working the moment a new one is issued. The swap only
    // succeeds for the request that still holds the old hash, so two refreshes can't both win.
    const next = generateSessionToken();
    const swapped = await prisma.userSession.updateMany({ where: { id: session.id, tokenHash: oldHash }, data: { tokenHash: next.hash, lastSeenAt: new Date() } });
    if (swapped.count === 0) return res.status(401).json({ message: 'Unauthorized' });
    setAuthCookies(res, signAccessToken({ sub: session.userId, org: session.organizationId }), next.raw);
    return res.json({ ok: true });
  } catch (error) {
    console.error('Error in POST /api/app/auth/refresh:', error);
    return res.status(500).json({ message: 'Failed to refresh session' });
  }
});

/**
 * @swagger
 * /api/app/auth/logout:
 *   post:
 *     summary: End the current session
 *     tags: [Auth]
 *     responses:
 *       200: { description: Signed out }
 */
router.post('/logout', async (req, res) => {
  const raw = req.cookies?.[REFRESH_COOKIE];
  try {
    if (typeof raw === 'string' && raw) {
      await prisma.userSession.deleteMany({ where: { tokenHash: hashSessionToken(raw) } });
    }
  } catch (error) {
    console.error('Error in POST /api/app/auth/logout:', error);
  }
  clearAuthCookies(res);
  return res.json({ ok: true });
});

/**
 * @swagger
 * /api/app/auth/config:
 *   get:
 *     summary: Which sign-in methods this deployment offers (drives the sign-in page)
 *     tags: [Auth]
 *     responses:
 *       200: { description: "{ providers: { google, microsoft }, passwordLogin }" }
 */
router.get('/config', (_req, res) => {
  res.json({
    providers: { google: isProviderConfigured('google'), microsoft: isProviderConfigured('microsoft') },
    passwordLogin: passwordLoginAllowed(),
  });
});

// /me serves both the browser (which may be mid-onboarding, with no workspace) and Pimon
// (internal key, always inside a workspace).
const authenticateMe = (req: Request, res: Response, next: NextFunction) =>
  isValidInternalServiceKey(req.headers['x-internal-service-key']) ? authenticateUser(req, res, next) : authenticateIdentity(req, res, next);

/**
 * @swagger
 * /api/app/auth/me:
 *   get:
 *     summary: The signed-in user, their active workspace and role (organization is null while
 *       onboarding), the workspaces they belong to, connected accounts and pending invites.
 *       Pimon reads this (internal key + X-User-Id/X-Organization-Id) to know who it is helping.
 *     tags: [Auth]
 *     responses:
 *       200: { description: Current user context }
 *       401: { description: Unauthorized }
 */
router.get('/me', authenticateMe, async (req, res) => {
  const userId = req.user?.id ?? req.identity!.userId;
  const activeOrgId = req.user?.organizationId ?? req.identity!.organizationId;
  try {
    const [user, memberships, accounts] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, firstName: true, lastName: true, timezone: true, avatarUrl: true },
      }),
      prisma.organizationMembership.findMany({
        where: { userId, isActive: true, organization: { isActive: true } },
        select: { role: true, organization: { select: { id: true, name: true, slug: true, timezone: true, emailDomain: true } } },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.connectedAccount.findMany({ where: { userId }, select: { provider: true, email: true, status: true, scopes: true } }),
    ]);
    if (!user) return res.status(401).json({ message: 'Unauthorized' });

    // The session's workspace only counts while the membership is still active.
    const active = memberships.find((m) => m.organization.id === activeOrgId) ?? null;
    const organization = active?.organization ?? null;
    // Today's work anniversary in this workspace, if it is one — the app and Pimon congratulate (D41).
    const workAnniversary = organization ? await myWorkAnniversary(organization.id, userId, organization.timezone).catch(() => null) : null;

    return res.json({
      user: { ...user, timezone: user.timezone ?? organization?.timezone ?? 'UTC' },
      organization,
      role: active?.role ?? null,
      workAnniversary,
      organizations: memberships.map((m) => ({ id: m.organization.id, name: m.organization.name, role: m.role })),
      connectedAccounts: accounts.map((a) => ({
        provider: a.provider,
        email: a.email,
        status: a.status,
        calendarConnected: a.status === 'active' && a.scopes.some((s) => /calendar/i.test(s)),
      })),
      pendingInvitations: organization ? [] : await pendingInvitationsFor(user.email),
    });
  } catch (error) {
    console.error('Error in GET /api/app/auth/me:', error);
    return res.status(500).json({ message: 'Failed to load profile' });
  }
});

const switchSchema = z.object({ organizationId: z.string().uuid('Invalid organization ID format') });

/**
 * @swagger
 * /api/app/auth/switch-organization:
 *   post:
 *     summary: Make another of the user's workspaces the active one
 *     tags: [Auth]
 *     responses:
 *       200: { description: Switched }
 *       404: { description: Not an active member of that workspace }
 */
router.post('/switch-organization', authenticateIdentity, async (req, res) => {
  const parsed = switchSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  const { userId } = req.identity!;
  try {
    const membership = await prisma.organizationMembership.findFirst({
      where: { userId, organizationId: parsed.data.organizationId, isActive: true, organization: { isActive: true } },
      select: { organizationId: true },
    });
    if (!membership) return res.status(404).json({ message: 'Workspace not found' });
    await switchSessionOrganization(req, res, userId, membership.organizationId);
    return res.json({ organizationId: membership.organizationId });
  } catch (error) {
    console.error('Error in POST /api/app/auth/switch-organization:', error);
    return res.status(500).json({ message: 'Failed to switch workspace' });
  }
});

const sessionParams = z.object({ id: z.string().uuid('Invalid session ID format') });

/**
 * @swagger
 * /api/app/auth/sessions:
 *   get:
 *     summary: Where you are signed in — one row per browser, newest first, with the device,
 *       when it was last active and which one is this browser. Browser session only (never Pimon).
 *     tags: [Auth]
 *     responses:
 *       200: { description: "{ sessions: [{ id, deviceLabel, createdAt, lastSeenAt, current }] }" }
 *       401: { description: Unauthorized }
 */
router.get('/sessions', authenticateIdentity, async (req, res) => {
  const { userId } = req.identity!;
  try {
    const [rows, currentId] = await Promise.all([
      prisma.userSession.findMany({
        where: { userId, expiresAt: { gt: new Date() } },
        orderBy: { lastSeenAt: 'desc' },
        take: 50,
        select: { id: true, deviceLabel: true, createdAt: true, lastSeenAt: true },
      }),
      currentSessionId(req, userId),
    ]);
    return res.json({ sessions: rows.map((r) => ({ ...r, current: r.id === currentId })) });
  } catch (error) {
    console.error('Error in GET /api/app/auth/sessions:', error);
    return res.status(500).json({ message: 'Failed to load your devices' });
  }
});

/**
 * @swagger
 * /api/app/auth/sessions/{id}:
 *   delete:
 *     summary: Sign out one of your other devices. Use /logout for this browser.
 *     tags: [Auth]
 *     responses:
 *       200: { description: Signed out }
 *       400: { description: That is this browser }
 *       404: { description: Not one of your sessions }
 */
router.delete('/sessions/:id', authenticateIdentity, async (req, res) => {
  const parsed = sessionParams.safeParse(req.params);
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  const { userId } = req.identity!;
  try {
    if ((await currentSessionId(req, userId)) === parsed.data.id) {
      return res.status(400).json({ message: 'That’s this browser — use Sign out instead.' });
    }
    const { count } = await prisma.userSession.deleteMany({ where: { id: parsed.data.id, userId } });
    if (count === 0) return res.status(404).json({ message: 'Session not found' });
    return res.json({ ok: true });
  } catch (error) {
    console.error('Error in DELETE /api/app/auth/sessions/:id:', error);
    return res.status(500).json({ message: 'Failed to sign that device out' });
  }
});

/**
 * @swagger
 * /api/app/auth/sessions/sign-out-others:
 *   post:
 *     summary: Sign out every device except this browser
 *     tags: [Auth]
 *     responses:
 *       200: { description: "{ signedOut }" }
 */
router.post('/sessions/sign-out-others', authenticateIdentity, async (req, res) => {
  const { userId } = req.identity!;
  try {
    const currentId = await currentSessionId(req, userId);
    const { count } = await prisma.userSession.deleteMany({ where: { userId, ...(currentId ? { id: { not: currentId } } : {}) } });
    return res.json({ signedOut: count });
  } catch (error) {
    console.error('Error in POST /api/app/auth/sessions/sign-out-others:', error);
    return res.status(500).json({ message: 'Failed to sign out your other devices' });
  }
});

export default router;
