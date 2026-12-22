import express from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { authenticateIdentity, authenticateUser, requireRole } from '../../middleware/auth';
import { recordAuditEvent } from '../../services/AuditEventService';
import { PERSONAL_EMAIL_WORKSPACE_MESSAGE, workspaceDomainFor } from '../../services/InvitationService';
import { createOrganizationWithOwner, isValidTimeZone } from '../../services/OrganizationService';
import { switchSessionOrganization } from '../../services/SessionService';

const router = express.Router();

const timezoneSchema = z.string().max(64).refine(isValidTimeZone, 'Invalid timezone');

const createSchema = z.object({
  // The company's name, shown everywhere (joining links say "Welcome to <name>") — never an email.
  name: z.string().trim().min(2, 'Workspace name is required').max(120).refine((v) => !v.includes('@'), 'Use your company’s name (like Shiva Roots), not an email address.'),
  timezone: timezoneSchema.optional().default('UTC'),
});

const settingsSchema = z
  .object({
    name: z.string().trim().min(2).max(120).refine((v) => !v.includes('@'), 'Use your company’s name (like Shiva Roots), not an email address.').optional(),
    timezone: timezoneSchema.optional(),
    autoJoinEnabled: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

const settingsSelect = { id: true, name: true, slug: true, timezone: true, emailDomain: true, autoJoinDomain: true, autoJoinEnabled: true } as const;

/**
 * @swagger
 * /api/app/organizations:
 *   post:
 *     summary: Create a workspace (onboarding). The caller becomes its OWNER and the session switches to it.
 *       The workspace is locked to the caller's company email domain — only accounts on that
 *       domain can join. A personal address (Gmail etc.) is refused.
 *     tags: [Workspace]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name]
 *             properties:
 *               name: { type: string, example: Mind Roots }
 *               timezone: { type: string, example: Asia/Kolkata }
 *     responses:
 *       201: { description: Workspace created }
 *       400: { description: Validation error, or a personal email address (code PERSONAL_EMAIL) }
 *       401: { description: Not signed in }
 */
router.post('/organizations', authenticateIdentity, async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  const { userId } = req.identity!;
  try {
    const me = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
    if (!me) return res.status(401).json({ message: 'Unauthorized' });
    const lock = workspaceDomainFor(me.email);
    if (!lock.allowed) return res.status(400).json({ message: PERSONAL_EMAIL_WORKSPACE_MESSAGE, code: 'PERSONAL_EMAIL' });
    const organization = await prisma.$transaction((tx) =>
      createOrganizationWithOwner(tx, { name: parsed.data.name, timezone: parsed.data.timezone, ownerUserId: userId, emailDomain: lock.domain }),
    );
    await switchSessionOrganization(req, res, userId, organization.id);
    req.user = { id: userId, organizationId: organization.id, role: 'OWNER', source: 'manual' };
    await recordAuditEvent(req, { action: 'organization.created', entityType: 'Organization', entityId: organization.id });
    return res.status(201).json({ organization: { id: organization.id, name: organization.name, slug: organization.slug, emailDomain: organization.emailDomain } });
  } catch (error) {
    console.error('Error in POST /api/app/organizations:', error);
    return res.status(500).json({ message: 'Failed to create workspace' });
  }
});

/**
 * @swagger
 * /api/app/organization:
 *   get:
 *     summary: The active workspace's settings
 *     tags: [Workspace]
 *     responses:
 *       200: { description: Settings }
 */
router.get('/organization', authenticateUser, async (req, res) => {
  try {
    const organization = await prisma.organization.findUnique({ where: { id: req.user!.organizationId }, select: settingsSelect });
    return res.json({ organization });
  } catch (error) {
    console.error('Error in GET /api/app/organization:', error);
    return res.status(500).json({ message: 'Failed to load workspace' });
  }
});

/**
 * @swagger
 * /api/app/organization:
 *   patch:
 *     summary: Update workspace settings (owner, admin). Auto-join admits anyone signing in on the
 *       workspace's company domain; it needs a locked workspace.
 *     tags: [Workspace]
 *     responses:
 *       200: { description: Updated }
 *       400: { description: Validation error, or auto-join on a workspace without a company domain }
 *       403: { description: Role not allowed }
 */
router.patch('/organization', authenticateUser, requireRole('OWNER', 'ADMIN'), async (req, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  const { organizationId } = req.user!;
  try {
    const data: Record<string, unknown> = {};
    if (parsed.data.name !== undefined) data.name = parsed.data.name;
    if (parsed.data.timezone !== undefined) data.timezone = parsed.data.timezone;
    if (parsed.data.autoJoinEnabled === true) {
      // Auto-join can only ever open the workspace's own company domain.
      const current = await prisma.organization.findUnique({ where: { id: organizationId }, select: { emailDomain: true } });
      if (!current?.emailDomain) {
        return res.status(400).json({ message: 'Auto-join needs a workspace that belongs to a company email domain.' });
      }
      data.autoJoinEnabled = true;
      data.autoJoinDomain = current.emailDomain;
    } else if (parsed.data.autoJoinEnabled === false) {
      data.autoJoinEnabled = false;
    }
    const organization = await prisma.organization.update({ where: { id: organizationId }, data, select: settingsSelect });
    await recordAuditEvent(req, { action: 'organization.updated', entityType: 'Organization', entityId: organizationId, metadata: parsed.data });
    return res.json({ organization });
  } catch (error) {
    console.error('Error in PATCH /api/app/organization:', error);
    return res.status(500).json({ message: 'Failed to update workspace' });
  }
});

const transferSchema = z.object({ userId: z.string().uuid('Invalid user ID format') }).strict();
const closeSchema = z.object({ confirmName: z.string().max(200) }).strict();

/**
 * @swagger
 * /api/app/organization/transfer-ownership:
 *   post:
 *     summary: Hand the workspace to another active member (owner only). They become OWNER and
 *       you become ADMIN, in one transaction.
 *     tags: [Workspace]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, required: [userId], properties: { userId: { type: string, format: uuid } } }
 *     responses:
 *       200: { description: Transferred }
 *       400: { description: Validation error, or yourself }
 *       403: { description: Not the owner }
 *       404: { description: Not an active member of this workspace }
 */
router.post('/organization/transfer-ownership', authenticateUser, requireRole('OWNER'), async (req, res) => {
  const parsed = transferSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  const { id: actorId, organizationId } = req.user!;
  const { userId } = parsed.data;
  if (userId === actorId) return res.status(400).json({ message: 'You already own this workspace.' });
  try {
    const target = await prisma.organizationMembership.findFirst({
      where: { organizationId, userId, isActive: true, user: { isActive: true } },
      select: { id: true, role: true },
    });
    if (!target) return res.status(404).json({ message: 'Member not found' });
    await prisma.$transaction([
      prisma.organizationMembership.update({ where: { id: target.id }, data: { role: 'OWNER' } }),
      prisma.organizationMembership.update({ where: { organizationId_userId: { organizationId, userId: actorId } }, data: { role: 'ADMIN' } }),
    ]);
    await recordAuditEvent(req, { action: 'organization.ownership_transferred', entityType: 'User', entityId: userId, metadata: { from: actorId, previousRole: target.role } });
    return res.json({ ok: true });
  } catch (error) {
    console.error('Error in POST /api/app/organization/transfer-ownership:', error);
    return res.status(500).json({ message: 'Failed to transfer ownership' });
  }
});

/**
 * @swagger
 * /api/app/organization/close:
 *   post:
 *     summary: Close the workspace (owner only). Everyone loses access at once; the data is kept,
 *       not erased (HR records end by status, never deletion). The caller must type the
 *       workspace's name. Their session moves to another workspace of theirs, or to onboarding.
 *     tags: [Workspace]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, required: [confirmName], properties: { confirmName: { type: string } } }
 *     responses:
 *       200: { description: "{ organizationId } — the workspace the session moved to, or null" }
 *       400: { description: The typed name doesn't match }
 *       403: { description: Not the owner }
 */
router.post('/organization/close', authenticateUser, requireRole('OWNER'), async (req, res) => {
  const parsed = closeSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  const { id: userId, organizationId } = req.user!;
  try {
    const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true } });
    if (!org) return res.status(404).json({ message: 'Workspace not found' });
    if (parsed.data.confirmName.trim().toLowerCase() !== org.name.trim().toLowerCase()) {
      return res.status(400).json({ message: `Type “${org.name}” to confirm.` });
    }
    await recordAuditEvent(req, { action: 'organization.closed', entityType: 'Organization', entityId: organizationId });
    await prisma.organization.update({ where: { id: organizationId }, data: { isActive: false, autoJoinEnabled: false } });
    // Open invitations stop working with the workspace (the invite routes also check isActive).
    await prisma.invitation.updateMany({ where: { organizationId, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
    const next = await prisma.organizationMembership.findFirst({
      where: { userId, isActive: true, organizationId: { not: organizationId }, organization: { isActive: true } },
      orderBy: { createdAt: 'asc' },
      select: { organizationId: true },
    });
    await switchSessionOrganization(req, res, userId, next?.organizationId ?? null);
    return res.json({ organizationId: next?.organizationId ?? null });
  } catch (error) {
    console.error('Error in POST /api/app/organization/close:', error);
    return res.status(500).json({ message: 'Failed to close the workspace' });
  }
});

export default router;
