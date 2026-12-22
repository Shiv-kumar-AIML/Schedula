import express from 'express';
import type { OrganizationRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { requireRole } from '../../middleware/auth';
import { recordAuditEvent } from '../../services/AuditEventService';
import { listOrganizationMembers, teamsByMember } from '../../services/TeamService';

const router = express.Router();

const listQuerySchema = z.object({
  q: z.string().max(100).optional(),
  withTeams: z.enum(['true', 'false']).optional(),
});
const userParams = z.object({ userId: z.string().uuid('Invalid user ID format') });
const updateSchema = z
  .object({
    role: z.enum(['OWNER', 'ADMIN', 'HR', 'MANAGER', 'MEMBER']).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => v.role !== undefined || v.isActive !== undefined, 'Nothing to update');

// Who may change whom: an owner manages everyone; an admin manages HR, managers and members.
const canManage = (actor: OrganizationRole, target: OrganizationRole) =>
  actor === 'OWNER' || (actor === 'ADMIN' && (target === 'HR' || target === 'MANAGER' || target === 'MEMBER'));

/**
 * @swagger
 * /api/app/members:
 *   get:
 *     summary: Active members of the current workspace (optionally filtered by name/email), with
 *       their workspace role and whether their calendar is connected
 *     tags: [Members]
 *     parameters:
 *       - in: query
 *         name: q
 *         schema: { type: string, maxLength: 100 }
 *       - in: query
 *         name: withTeams
 *         description: Also return each person's teams in this workspace ({ id, name }[])
 *         schema: { type: string, enum: ['true', 'false'] }
 *     responses:
 *       200: { description: Members }
 *       401: { description: Unauthorized }
 */
router.get('/', async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  try {
    const organizationId = req.user!.organizationId;
    const members = await listOrganizationMembers(organizationId, parsed.data.q);
    if (parsed.data.withTeams !== 'true') return res.json({ members });
    const teams = await teamsByMember(organizationId, members.map((m) => m.userId));
    return res.json({ members: members.map((m) => ({ ...m, teams: teams.get(m.userId) ?? [] })) });
  } catch (error) {
    console.error('Error in GET /api/app/members:', error);
    return res.status(500).json({ message: 'Failed to load members' });
  }
});

/**
 * @swagger
 * /api/app/members/{userId}:
 *   patch:
 *     summary: Change a member's role or remove them from the workspace (owner, admin). An admin
 *       can only manage managers and members; nobody can change themselves; the workspace always
 *       keeps at least one owner. Removing someone also takes them out of every team.
 *     tags: [Members]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               role: { type: string, enum: [OWNER, ADMIN, MANAGER, MEMBER] }
 *               isActive: { type: boolean }
 *     responses:
 *       200: { description: Updated member }
 *       403: { description: Not allowed to manage this member }
 *       404: { description: Not a member of this workspace }
 *       409: { description: Would leave the workspace without an owner }
 */
router.patch('/:userId', requireRole('OWNER', 'ADMIN'), async (req, res) => {
  const params = userParams.safeParse(req.params);
  const body = updateSchema.safeParse(req.body);
  if (!params.success || !body.success) {
    return res.status(400).json({ message: 'Validation Error', errors: [...(params.error?.issues ?? []), ...(body.error?.issues ?? [])] });
  }
  const { id: actorId, organizationId, role: actorRole } = req.user!;
  const { userId } = params.data;
  const { role, isActive } = body.data;

  if (userId === actorId) return res.status(403).json({ message: 'You can’t change your own role or remove yourself.', code: 'FORBIDDEN' });

  try {
    const target = await prisma.organizationMembership.findUnique({ where: { organizationId_userId: { organizationId, userId } } });
    if (!target) return res.status(404).json({ message: 'Member not found' });
    if (!canManage(actorRole, target.role) || (role && !canManage(actorRole, role))) {
      return res.status(403).json({ message: 'You don’t have permission to change this member.', code: 'FORBIDDEN' });
    }

    const losesOwner = target.role === 'OWNER' && target.isActive && ((role && role !== 'OWNER') || isActive === false);
    if (losesOwner) {
      const owners = await prisma.organizationMembership.count({ where: { organizationId, role: 'OWNER', isActive: true } });
      if (owners <= 1) return res.status(409).json({ message: 'A workspace needs at least one owner. Make someone else owner first.' });
    }

    await prisma.$transaction(async (tx) => {
      await tx.organizationMembership.update({
        where: { id: target.id },
        data: { ...(role ? { role } : {}), ...(isActive !== undefined ? { isActive } : {}) },
      });
      if (isActive === false) {
        await tx.teamMembership.deleteMany({ where: { userId, team: { organizationId } } });
      }
    });
    await recordAuditEvent(req, {
      action: isActive === false ? 'member.removed' : isActive === true ? 'member.restored' : 'member.role_changed',
      entityType: 'User',
      entityId: userId,
      metadata: { from: target.role, to: role ?? target.role },
    });
    const updated = await prisma.organizationMembership.findUnique({
      where: { id: target.id },
      select: { role: true, isActive: true, user: { select: { id: true, firstName: true, lastName: true, email: true } } },
    });
    return res.json({ member: updated });
  } catch (error) {
    console.error('Error in PATCH /api/app/members/:userId:', error);
    return res.status(500).json({ message: 'Failed to update member' });
  }
});

export default router;
