import express from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { authenticateIdentity, authenticateUser, requireRole } from '../../middleware/auth';
import { recordAuditEvent } from '../../services/AuditEventService';
import { FREE_MAIL_DOMAINS, emailDomain } from '../../services/InvitationService';
import { createOrganizationWithOwner, isValidTimeZone } from '../../services/OrganizationService';
import { switchSessionOrganization } from '../../services/SessionService';

const router = express.Router();

const timezoneSchema = z.string().max(64).refine(isValidTimeZone, 'Invalid timezone');

const createSchema = z.object({
  name: z.string().trim().min(2, 'Workspace name is required').max(120),
  timezone: timezoneSchema.optional().default('UTC'),
});

const settingsSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    timezone: timezoneSchema.optional(),
    autoJoinEnabled: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

const settingsSelect = { id: true, name: true, slug: true, timezone: true, autoJoinDomain: true, autoJoinEnabled: true } as const;

/**
 * @swagger
 * /api/app/organizations:
 *   post:
 *     summary: Create a workspace (onboarding). The caller becomes its OWNER and the session switches to it.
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
 *       400: { description: Validation error }
 *       401: { description: Not signed in }
 */
router.post('/organizations', authenticateIdentity, async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  const { userId } = req.identity!;
  try {
    const organization = await prisma.$transaction((tx) =>
      createOrganizationWithOwner(tx, { name: parsed.data.name, timezone: parsed.data.timezone, ownerUserId: userId }),
    );
    await switchSessionOrganization(req, res, userId, organization.id);
    req.user = { id: userId, organizationId: organization.id, role: 'OWNER', source: 'manual' };
    await recordAuditEvent(req, { action: 'organization.created', entityType: 'Organization', entityId: organization.id });
    return res.status(201).json({ organization: { id: organization.id, name: organization.name, slug: organization.slug } });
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
 *     summary: Update workspace settings (owner, admin). Turning on auto-join sets the domain to
 *       the caller's own email domain — never a free-mail domain.
 *     tags: [Workspace]
 *     responses:
 *       200: { description: Updated }
 *       400: { description: Validation error, or auto-join with a free-mail address }
 *       403: { description: Role not allowed }
 */
router.patch('/organization', authenticateUser, requireRole('OWNER', 'ADMIN'), async (req, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  const { id: userId, organizationId } = req.user!;
  try {
    const data: Record<string, unknown> = {};
    if (parsed.data.name !== undefined) data.name = parsed.data.name;
    if (parsed.data.timezone !== undefined) data.timezone = parsed.data.timezone;
    if (parsed.data.autoJoinEnabled === true) {
      // Only your own company domain can be claimed, and never gmail.com & co.
      const me = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
      const domain = emailDomain(me?.email ?? '');
      if (!domain || FREE_MAIL_DOMAINS.has(domain)) {
        return res.status(400).json({ message: 'Auto-join needs a company email address, not a personal one like Gmail.' });
      }
      data.autoJoinEnabled = true;
      data.autoJoinDomain = domain;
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

export default router;
