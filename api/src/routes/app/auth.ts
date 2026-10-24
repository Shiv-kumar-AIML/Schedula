import express from 'express';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { authenticateUser } from '../../middleware/auth';
import { authLimiter } from '../../middleware/rateLimiters';
import { createOrganizationWithOwner, isValidTimeZone } from '../../services/OrganizationService';
import { startSession } from '../../services/SessionService';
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

const registerSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required').max(80),
  lastName: z.string().trim().max(80).optional().default(''),
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(254),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  organizationName: z.string().trim().min(2, 'Organization name is required').max(120),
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
 *     summary: Sign up — creates the user, their organization (as OWNER) and a session
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [firstName, email, password, organizationName]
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
router.post('/register', authLimiter, async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  const { firstName, lastName, email, password, organizationName, timezone } = parsed.data;

  try {
    const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (existing) return res.status(409).json({ message: 'An account with this email already exists.' });

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const { user, organization } = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({ data: { email, passwordHash, firstName, lastName, timezone } });
      const organization = await createOrganizationWithOwner(tx, { name: organizationName, timezone, ownerUserId: user.id });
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
 *     summary: Sign in. Without organizationId the user's oldest active membership is used.
 *     tags: [Auth]
 *     responses:
 *       200: { description: Signed in }
 *       401: { description: Wrong email or password }
 *       403: { description: No active organization membership }
 */
router.post('/login', authLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  const { email, password, organizationId } = parsed.data;

  try {
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true, passwordHash: true, isActive: true } });
    const passwordOk = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !passwordOk || !user.isActive) return res.status(401).json({ message: 'Incorrect email or password.' });

    const membership = await prisma.organizationMembership.findFirst({
      where: { userId: user.id, isActive: true, organization: { isActive: true }, ...(organizationId ? { organizationId } : {}) },
      orderBy: { createdAt: 'asc' },
      select: { organizationId: true },
    });
    if (!membership) return res.status(403).json({ message: 'You are not an active member of any organization.' });

    await startSession(res, user.id, membership.organizationId);
    return res.json({ userId: user.id, organizationId: membership.organizationId });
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
    const session = await prisma.userSession.findUnique({ where: { tokenHash: hashSessionToken(raw) } });
    if (!session || session.expiresAt <= new Date()) {
      if (session) await prisma.userSession.delete({ where: { id: session.id } });
      clearAuthCookies(res);
      return res.status(401).json({ message: 'Unauthorized' });
    }

    // Rotate: the old refresh token stops working the moment a new one is issued.
    const next = generateSessionToken();
    await prisma.userSession.update({ where: { id: session.id }, data: { tokenHash: next.hash } });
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
 * /api/app/auth/me:
 *   get:
 *     summary: The signed-in user, their active organization and role. Pimon reads this
 *       (via the internal key + X-User-Id/X-Organization-Id) to know who it is helping.
 *     tags: [Auth]
 *     responses:
 *       200: { description: Current user context }
 *       401: { description: Unauthorized }
 */
router.get('/me', authenticateUser, async (req, res) => {
  const { id, organizationId, role } = req.user!;
  try {
    const [user, organization, memberships] = await Promise.all([
      prisma.user.findUnique({ where: { id }, select: { id: true, email: true, firstName: true, lastName: true, timezone: true } }),
      prisma.organization.findUnique({ where: { id: organizationId }, select: { id: true, name: true, slug: true, timezone: true } }),
      prisma.organizationMembership.findMany({
        where: { userId: id, isActive: true, organization: { isActive: true } },
        select: { role: true, organization: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    if (!user || !organization) return res.status(401).json({ message: 'Unauthorized' });

    return res.json({
      user: { ...user, timezone: user.timezone ?? organization.timezone },
      organization,
      role,
      organizations: memberships.map((m) => ({ id: m.organization.id, name: m.organization.name, role: m.role })),
    });
  } catch (error) {
    console.error('Error in GET /api/app/auth/me:', error);
    return res.status(500).json({ message: 'Failed to load profile' });
  }
});

export default router;
