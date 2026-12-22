import express from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { authenticateIdentity, authenticateUser, requireRole } from '../../middleware/auth';
import { authLimiter } from '../../middleware/rateLimiters';
import { recordAuditEvent } from '../../services/AuditEventService';
import {
  InvitationError,
  acceptInvitation,
  acceptOwnEmailInvitation,
  createInvitation,
  domainMismatchMessage,
  emailAllowedIn,
  findUsableInvitation,
} from '../../services/InvitationService';
import { EmployeeError, announceJoin, fromDbDate } from '../../services/EmployeeService';
import { switchSessionOrganization } from '../../services/SessionService';

const router = express.Router();

const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{20,128}$/, 'Invalid invite token');

const createSchema = z.object({
  // Omit for a shareable link anyone can use until it expires.
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(254).nullish(),
  role: z.enum(['ADMIN', 'HR', 'MANAGER', 'MEMBER']).optional().default('MEMBER'),
});

const acceptSchema = z.union([z.object({ token: tokenSchema }), z.object({ invitationId: z.string().uuid() })]);
const idParams = z.object({ id: z.string().uuid('Invalid invitation ID format') });

const invitationErrorStatus = (error: InvitationError) =>
  error.code === 'INVITE_EMAIL_MISMATCH' || error.code === 'INVITE_DOMAIN_MISMATCH' ? 403 : error.code === 'INVITE_EXPIRED' ? 410 : 404;

/**
 * @swagger
 * /api/app/invitations:
 *   post:
 *     summary: Invite someone to the workspace (owner, admin). With an email it's a personal,
 *       single-use invite; without one it's a link anyone on the company domain can use for
 *       7 days. In a workspace locked to a company domain, an email invite must be on that domain.
 *       The URL is only returned here — it can't be shown again.
 *     tags: [Invitations]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               email: { type: string, format: email, nullable: true }
 *               role: { type: string, enum: [ADMIN, MANAGER, MEMBER] }
 *     responses:
 *       201: { description: "{ invitation, url }" }
 *       400: { description: Validation error, or an email outside the company domain (code DOMAIN_MISMATCH) }
 *       403: { description: Role not allowed (only an owner can invite admins) }
 *       409: { description: Already an active member }
 */
router.post('/', authenticateUser, requireRole('OWNER', 'ADMIN'), async (req, res) => {
  const parsed = createSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  const { id: userId, organizationId, role } = req.user!;
  const { email, role: inviteRole } = parsed.data;
  if (inviteRole === 'ADMIN' && role !== 'OWNER') {
    return res.status(403).json({ message: 'Only the workspace owner can invite admins.', code: 'FORBIDDEN' });
  }
  try {
    if (email) {
      const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { emailDomain: true } });
      if (org?.emailDomain && !emailAllowedIn(org.emailDomain, email)) {
        return res.status(400).json({ message: domainMismatchMessage(org.emailDomain).replace('Sign in with your company email.', 'Invite their company email.'), code: 'DOMAIN_MISMATCH' });
      }
      const member = await prisma.organizationMembership.findFirst({
        where: { organizationId, isActive: true, user: { email } },
        select: { id: true },
      });
      if (member) return res.status(409).json({ message: 'That person is already in this workspace.' });
    }
    const result = await createInvitation({ organizationId, invitedById: userId, email: email ?? null, role: inviteRole });
    await recordAuditEvent(req, { action: 'invitation.created', entityType: 'Invitation', entityId: result.invitation.id, metadata: { email: email ?? null, role: inviteRole } });
    return res.status(201).json(result);
  } catch (error) {
    console.error('Error in POST /api/app/invitations:', error);
    return res.status(500).json({ message: 'Failed to create invitation' });
  }
});

/**
 * @swagger
 * /api/app/invitations:
 *   get:
 *     summary: Pending invitations of the workspace (owner, admin)
 *     tags: [Invitations]
 *     responses:
 *       200: { description: Invitations that are not accepted, revoked or expired }
 */
router.get('/', authenticateUser, requireRole('OWNER', 'ADMIN'), async (req, res) => {
  try {
    const invitations = await prisma.invitation.findMany({
      where: { organizationId: req.user!.organizationId, revokedAt: null, acceptedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
    });
    return res.json({ invitations });
  } catch (error) {
    console.error('Error in GET /api/app/invitations:', error);
    return res.status(500).json({ message: 'Failed to load invitations' });
  }
});

/**
 * @swagger
 * /api/app/invitations/{id}:
 *   delete:
 *     summary: Revoke an invitation (owner, admin). Its link stops working immediately.
 *     tags: [Invitations]
 *     responses:
 *       200: { description: Revoked }
 *       404: { description: Not found in this workspace }
 */
router.delete('/:id', authenticateUser, requireRole('OWNER', 'ADMIN'), async (req, res) => {
  const parsed = idParams.safeParse(req.params);
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  try {
    const { count } = await prisma.invitation.updateMany({
      where: { id: parsed.data.id, organizationId: req.user!.organizationId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (count === 0) return res.status(404).json({ message: 'Invitation not found' });
    await recordAuditEvent(req, { action: 'invitation.revoked', entityType: 'Invitation', entityId: parsed.data.id });
    return res.json({ ok: true });
  } catch (error) {
    console.error('Error in DELETE /api/app/invitations/:id:', error);
    return res.status(500).json({ message: 'Failed to revoke invitation' });
  }
});

/**
 * @swagger
 * /api/app/invitations/preview/{token}:
 *   get:
 *     summary: Public — what an invite link is for (workspace name, who invited, role), shown
 *       before sign-in on the /invite page.
 *     tags: [Invitations]
 *     responses:
 *       200: { description: Invite details }
 *       404: { description: Not valid }
 *       410: { description: Expired or already used }
 */
router.get('/preview/:token', authLimiter, async (req, res) => {
  const token = tokenSchema.safeParse(req.params.token);
  if (!token.success) return res.status(404).json({ message: 'This invite link is not valid.' });
  try {
    const invitation = await findUsableInvitation(prisma, token.data);
    const inviter = await prisma.user.findUnique({ where: { id: invitation.invitedById }, select: { firstName: true, lastName: true } });
    // A joining link greets the person by name with their job, so they know it's real before
    // signing in. Only what HR wrote for THEM; the token is the secret that unlocks it.
    const employee = invitation.employeeId
      ? await prisma.employeeProfile.findFirst({
          where: { id: invitation.employeeId, organizationId: invitation.organizationId },
          select: {
            firstName: true,
            lastName: true,
            designation: true,
            joiningDate: true,
            department: { select: { name: true } },
            manager: { select: { firstName: true, lastName: true } },
          },
        })
      : null;
    const teams = invitation.employeeId
      ? await prisma.invitationTeam.findMany({ where: { invitationId: invitation.id, organizationId: invitation.organizationId }, select: { team: { select: { name: true } } } })
      : [];
    return res.json({
      organizationName: invitation.organization.name,
      invitedBy: inviter ? [inviter.firstName, inviter.lastName].filter(Boolean).join(' ') : null,
      role: invitation.role,
      email: invitation.email,
      // Only accounts on this domain can accept (null = any email).
      emailDomain: invitation.organization.emailDomain,
      expiresAt: invitation.expiresAt,
      // A company join link: its name, and that joiners add their own job details next.
      joinLink: !invitation.email && invitation.collectProfile ? { label: invitation.label } : null,
      employee: employee
        ? {
            firstName: employee.firstName,
            lastName: employee.lastName,
            designation: employee.designation,
            department: employee.department?.name ?? null,
            manager: employee.manager ? [employee.manager.firstName, employee.manager.lastName].filter(Boolean).join(' ') : null,
            joiningDate: fromDbDate(employee.joiningDate),
            teams: teams.map((t) => t.team.name),
          }
        : null,
    });
  } catch (error) {
    if (error instanceof InvitationError) return res.status(invitationErrorStatus(error)).json({ message: error.message, code: error.code });
    console.error('Error in GET /api/app/invitations/preview:', error);
    return res.status(500).json({ message: 'Failed to load invitation' });
  }
});

/**
 * @swagger
 * /api/app/invitations/accept:
 *   post:
 *     summary: Accept an invite as the signed-in user — by link token, or by id for an email
 *       invite addressed to them. The session switches to that workspace.
 *     tags: [Invitations]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             oneOf:
 *               - { type: object, required: [token], properties: { token: { type: string } } }
 *               - { type: object, required: [invitationId], properties: { invitationId: { type: string, format: uuid } } }
 *     responses:
 *       200: { description: Joined }
 *       403: { description: The invite is for a different email, or the account is outside the company domain }
 *       404: { description: Not valid }
 *       410: { description: Expired }
 */
router.post('/accept', authenticateIdentity, async (req, res) => {
  const parsed = acceptSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  const { userId } = req.identity!;
  try {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true } });
    if (!user) return res.status(401).json({ message: 'Unauthorized' });
    const body = parsed.data;
    const organizationId = await prisma.$transaction((tx) =>
      'token' in body ? acceptInvitation(tx, body.token, user) : acceptOwnEmailInvitation(tx, body.invitationId, user),
    );
    await switchSessionOrganization(req, res, userId, organizationId);
    req.user = { id: userId, organizationId, role: 'MEMBER', source: 'manual' };
    await recordAuditEvent(req, { action: 'member.joined', entityType: 'User', entityId: userId, metadata: { via: 'invite' } });
    void announceJoin(organizationId, userId);
    return res.json({ organizationId });
  } catch (error) {
    if (error instanceof InvitationError) return res.status(invitationErrorStatus(error)).json({ message: error.message, code: error.code });
    if (error instanceof EmployeeError) return res.status(error.status).json({ message: error.message, code: error.code });
    console.error('Error in POST /api/app/invitations/accept:', error);
    return res.status(500).json({ message: 'Failed to accept invitation' });
  }
});

export default router;
