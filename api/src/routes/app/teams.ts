import express from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { requireRole } from '../../middleware/auth';
import { recordAuditEvent } from '../../services/AuditEventService';
import { TEAM_CREATOR_ROLES, canManageTeam, getTeam, listTeams } from '../../services/TeamService';
import { notifyTeamChannelChanged, removeStoredFiles, teamAttachmentKeys, teamMemberIds } from '../../services/ChatService';

// Teams are groups inside the company. Workspace managers (owner, admin, HR, managers) create them
// (the creator becomes LEAD); a team's LEADs and workspace managers manage it; anyone can leave.
// A regular member doesn't create teams or add people (D38).

const router = express.Router();

const teamParams = z.object({ id: z.string().uuid('Invalid team ID format') });
const memberParams = z.object({ id: z.string().uuid('Invalid team ID format'), userId: z.string().uuid('Invalid user ID format') });
const listQuerySchema = z.object({ mine: z.enum(['true', 'false']).optional() });

const createTeamSchema = z.object({
  name: z.string().trim().min(1, 'Team name is required').max(80),
  description: z.string().trim().max(500).nullish(),
  // Optional initial members (besides the creator).
  memberIds: z.array(z.string().uuid()).max(100).optional().default([]),
});

const updateTeamSchema = z
  .object({ name: z.string().trim().min(1).max(80).optional(), description: z.string().trim().max(500).nullish() })
  .refine((v) => v.name !== undefined || v.description !== undefined, 'Nothing to update');

const addMembersSchema = z.object({
  userIds: z.array(z.string().uuid('Invalid user ID format')).min(1).max(100),
  role: z.enum(['LEAD', 'MEMBER']).optional().default('MEMBER'),
});

const memberRoleSchema = z.object({ role: z.enum(['LEAD', 'MEMBER']) });

const badRequest = (res: express.Response, ...results: { success: boolean; error?: z.ZodError }[]) =>
  res.status(400).json({ message: 'Validation Error', errors: results.flatMap((r) => r.error?.issues ?? []) });

const notAllowed = (res: express.Response) =>
  res.status(403).json({ message: 'Only this team’s leads or a manager can do this.', code: 'FORBIDDEN' });

const uniqueNameConflict = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

/** Active members of the workspace among `userIds`. */
const activeMemberIds = async (organizationId: string, userIds: string[]) =>
  (
    await prisma.organizationMembership.findMany({
      where: { organizationId, isActive: true, userId: { in: userIds } },
      select: { userId: true },
    })
  ).map((m) => m.userId);

/**
 * @swagger
 * /api/app/teams:
 *   get:
 *     summary: The workspace's teams (mine=true → only teams the user is in), each with member
 *       count, leads and the caller's own role in it
 *     tags: [Teams]
 *     parameters:
 *       - in: query
 *         name: mine
 *         schema: { type: string, enum: ['true', 'false'] }
 *     responses:
 *       200: { description: Teams }
 *       401: { description: Unauthorized }
 */
router.get('/', async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) return badRequest(res, parsed);
  try {
    const { id, organizationId } = req.user!;
    return res.json({ teams: await listTeams(organizationId, id, { onlyMine: parsed.data.mine === 'true' }) });
  } catch (error) {
    console.error('Error in GET /api/app/teams:', error);
    return res.status(500).json({ message: 'Failed to load teams' });
  }
});

/**
 * @swagger
 * /api/app/teams:
 *   post:
 *     summary: Create a team (owner, admin, HR or a manager — not a regular member); the creator
 *       becomes its lead. memberIds adds
 *       people straight away (workspace members only).
 *     tags: [Teams]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name]
 *             properties:
 *               name: { type: string, maxLength: 80 }
 *               description: { type: string, maxLength: 500, nullable: true }
 *               memberIds: { type: array, items: { type: string, format: uuid } }
 *     responses:
 *       201: { description: Team created }
 *       400: { description: Validation error, or someone in memberIds isn't in the workspace }
 *       409: { description: A team with this name already exists }
 */
router.post('/', requireRole(...TEAM_CREATOR_ROLES), async (req, res) => {
  const parsed = createTeamSchema.safeParse(req.body);
  if (!parsed.success) return badRequest(res, parsed);
  const { id: userId, organizationId } = req.user!;
  const others = [...new Set(parsed.data.memberIds)].filter((id) => id !== userId);

  try {
    const valid = await activeMemberIds(organizationId, others);
    if (valid.length !== others.length) return res.status(400).json({ message: 'Some of those people are not in this company.' });

    const team = await prisma.team.create({
      data: {
        organizationId,
        name: parsed.data.name,
        description: parsed.data.description ?? null,
        members: { create: [{ userId, role: 'LEAD' }, ...others.map((id) => ({ userId: id, role: 'MEMBER' as const }))] },
      },
      select: { id: true },
    });
    await recordAuditEvent(req, { action: 'team.created', entityType: 'Team', entityId: team.id, metadata: { members: others.length + 1 } });
    void notifyTeamChannelChanged(organizationId, team.id);
    return res.status(201).json({ team: await getTeam(organizationId, team.id) });
  } catch (error) {
    if (uniqueNameConflict(error)) return res.status(409).json({ message: 'A team with this name already exists.' });
    console.error('Error in POST /api/app/teams:', error);
    return res.status(500).json({ message: 'Failed to create team' });
  }
});

/**
 * @swagger
 * /api/app/teams/{id}:
 *   get:
 *     summary: One team with its members (name, email, timezone, team role, calendar connected)
 *     tags: [Teams]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *     responses:
 *       200: { description: Team details }
 *       400: { description: Invalid id }
 *       404: { description: Not found in this workspace }
 */
router.get('/:id', async (req, res) => {
  const parsed = teamParams.safeParse(req.params);
  if (!parsed.success) return badRequest(res, parsed);
  try {
    const team = await getTeam(req.user!.organizationId, parsed.data.id);
    if (!team) return res.status(404).json({ message: 'Team not found' });
    return res.json({ team, canManage: await canManageTeam(req.user!, team.id) });
  } catch (error) {
    console.error('Error in GET /api/app/teams/:id:', error);
    return res.status(500).json({ message: 'Failed to load team' });
  }
});

/**
 * @swagger
 * /api/app/teams/{id}:
 *   patch:
 *     summary: Rename a team or change its description (team leads, workspace managers)
 *     tags: [Teams]
 *     responses:
 *       200: { description: Updated }
 *       403: { description: Not a lead or manager }
 *       404: { description: Not found }
 *       409: { description: Name taken }
 */
router.patch('/:id', async (req, res) => {
  const params = teamParams.safeParse(req.params);
  const body = updateTeamSchema.safeParse(req.body);
  if (!params.success || !body.success) return badRequest(res, params, body);
  const { organizationId } = req.user!;
  try {
    const team = await prisma.team.findFirst({ where: { id: params.data.id, organizationId }, select: { id: true } });
    if (!team) return res.status(404).json({ message: 'Team not found' });
    if (!(await canManageTeam(req.user!, team.id))) return notAllowed(res);
    await prisma.team.update({
      where: { id: team.id },
      data: {
        ...(body.data.name !== undefined ? { name: body.data.name } : {}),
        ...(body.data.description !== undefined ? { description: body.data.description ?? null } : {}),
      },
    });
    await recordAuditEvent(req, { action: 'team.updated', entityType: 'Team', entityId: team.id });
    void notifyTeamChannelChanged(organizationId, team.id);
    return res.json({ team: await getTeam(organizationId, team.id) });
  } catch (error) {
    if (uniqueNameConflict(error)) return res.status(409).json({ message: 'A team with this name already exists.' });
    console.error('Error in PATCH /api/app/teams/:id:', error);
    return res.status(500).json({ message: 'Failed to update team' });
  }
});

/**
 * @swagger
 * /api/app/teams/{id}:
 *   delete:
 *     summary: Delete a team (team leads, workspace managers). People stay in the workspace.
 *     tags: [Teams]
 *     responses:
 *       200: { description: Deleted }
 *       403: { description: Not a lead or manager }
 *       404: { description: Not found }
 */
router.delete('/:id', async (req, res) => {
  const parsed = teamParams.safeParse(req.params);
  if (!parsed.success) return badRequest(res, parsed);
  try {
    const team = await prisma.team.findFirst({ where: { id: parsed.data.id, organizationId: req.user!.organizationId }, select: { id: true, name: true } });
    if (!team) return res.status(404).json({ message: 'Team not found' });
    if (!(await canManageTeam(req.user!, team.id))) return notAllowed(res);
    // Read who was in it first: deleting the team deletes its channel.
    const formerMembers = await teamMemberIds(team.id).catch(() => [] as string[]);
    const files = await teamAttachmentKeys(req.user!.organizationId, team.id);
    await prisma.$transaction([
      // A call started from the channel outlives it (it keeps its own chat).
      prisma.calendarEntry.updateMany({ where: { organizationId: req.user!.organizationId, sourceConversation: { teamId: team.id } }, data: { sourceConversationId: null } }),
      prisma.team.delete({ where: { id: team.id } }),
    ]);
    void removeStoredFiles(files);
    await recordAuditEvent(req, { action: 'team.deleted', entityType: 'Team', entityId: team.id, metadata: { name: team.name } });
    void notifyTeamChannelChanged(req.user!.organizationId, team.id, formerMembers);
    return res.json({ ok: true });
  } catch (error) {
    console.error('Error in DELETE /api/app/teams/:id:', error);
    return res.status(500).json({ message: 'Failed to delete team' });
  }
});

/**
 * @swagger
 * /api/app/teams/{id}/members:
 *   post:
 *     summary: Add workspace members to a team (team leads, workspace managers). People already
 *       in the team are skipped.
 *     tags: [Teams]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [userIds]
 *             properties:
 *               userIds: { type: array, items: { type: string, format: uuid } }
 *               role: { type: string, enum: [LEAD, MEMBER] }
 *     responses:
 *       201: { description: Team with its new members }
 *       400: { description: Someone isn't in this workspace }
 *       403: { description: Not a lead or manager }
 *       404: { description: Team not found }
 */
router.post('/:id/members', async (req, res) => {
  const params = teamParams.safeParse(req.params);
  const body = addMembersSchema.safeParse(req.body);
  if (!params.success || !body.success) return badRequest(res, params, body);
  const { organizationId } = req.user!;
  try {
    const team = await prisma.team.findFirst({ where: { id: params.data.id, organizationId }, select: { id: true } });
    if (!team) return res.status(404).json({ message: 'Team not found' });
    if (!(await canManageTeam(req.user!, team.id))) return notAllowed(res);

    const wanted = [...new Set(body.data.userIds)];
    const valid = await activeMemberIds(organizationId, wanted);
    if (valid.length !== wanted.length) return res.status(400).json({ message: 'Some of those people are not in this company.' });

    const { count } = await prisma.teamMembership.createMany({
      data: wanted.map((userId) => ({ teamId: team.id, userId, role: body.data.role })),
      skipDuplicates: true,
    });
    await recordAuditEvent(req, { action: 'team.members_added', entityType: 'Team', entityId: team.id, metadata: { userIds: wanted, added: count } });
    void notifyTeamChannelChanged(organizationId, team.id);
    return res.status(201).json({ team: await getTeam(organizationId, team.id), added: count });
  } catch (error) {
    console.error('Error in POST /api/app/teams/:id/members:', error);
    return res.status(500).json({ message: 'Failed to add team members' });
  }
});

/**
 * @swagger
 * /api/app/teams/{id}/members/{userId}:
 *   patch:
 *     summary: Make a team member a lead or a regular member (team leads, workspace managers)
 *     tags: [Teams]
 *     responses:
 *       200: { description: Updated team }
 *       403: { description: Not a lead or manager }
 *       404: { description: Team or member not found }
 *       409: { description: Would leave the team without a lead }
 */
router.patch('/:id/members/:userId', async (req, res) => {
  const params = memberParams.safeParse(req.params);
  const body = memberRoleSchema.safeParse(req.body);
  if (!params.success || !body.success) return badRequest(res, params, body);
  const { organizationId } = req.user!;
  try {
    const team = await prisma.team.findFirst({ where: { id: params.data.id, organizationId }, select: { id: true } });
    if (!team) return res.status(404).json({ message: 'Team not found' });
    if (!(await canManageTeam(req.user!, team.id))) return notAllowed(res);

    const membership = await prisma.teamMembership.findUnique({ where: { teamId_userId: { teamId: team.id, userId: params.data.userId } } });
    if (!membership) return res.status(404).json({ message: 'That person is not in this team.' });
    if (membership.role === 'LEAD' && body.data.role === 'MEMBER') {
      const leads = await prisma.teamMembership.count({ where: { teamId: team.id, role: 'LEAD' } });
      if (leads <= 1) return res.status(409).json({ message: 'A team needs at least one lead. Make someone else lead first.' });
    }
    await prisma.teamMembership.update({ where: { id: membership.id }, data: { role: body.data.role } });
    await recordAuditEvent(req, { action: 'team.member_role_changed', entityType: 'Team', entityId: team.id, metadata: { userId: params.data.userId, role: body.data.role } });
    return res.json({ team: await getTeam(organizationId, team.id) });
  } catch (error) {
    console.error('Error in PATCH /api/app/teams/:id/members/:userId:', error);
    return res.status(500).json({ message: 'Failed to update team member' });
  }
});

/**
 * @swagger
 * /api/app/teams/{id}/members/{userId}:
 *   delete:
 *     summary: Remove someone from a team (team leads, workspace managers), or leave a team
 *       yourself (userId = your own id). The last lead can't leave while others remain.
 *     tags: [Teams]
 *     responses:
 *       200: { description: Removed }
 *       403: { description: Not allowed }
 *       404: { description: Team or member not found }
 *       409: { description: Last lead with other members still in the team }
 */
router.delete('/:id/members/:userId', async (req, res) => {
  const parsed = memberParams.safeParse(req.params);
  if (!parsed.success) return badRequest(res, parsed);
  const { id: actorId, organizationId } = req.user!;
  const leaving = parsed.data.userId === actorId;
  try {
    const team = await prisma.team.findFirst({ where: { id: parsed.data.id, organizationId }, select: { id: true } });
    if (!team) return res.status(404).json({ message: 'Team not found' });
    if (!leaving && !(await canManageTeam(req.user!, team.id))) return notAllowed(res);

    const membership = await prisma.teamMembership.findUnique({ where: { teamId_userId: { teamId: team.id, userId: parsed.data.userId } } });
    if (!membership) return res.status(404).json({ message: 'That person is not in this team.' });
    if (membership.role === 'LEAD') {
      const [leads, total] = await Promise.all([
        prisma.teamMembership.count({ where: { teamId: team.id, role: 'LEAD' } }),
        prisma.teamMembership.count({ where: { teamId: team.id } }),
      ]);
      if (leads <= 1 && total > 1) return res.status(409).json({ message: 'A team needs at least one lead. Make someone else lead first.' });
    }
    await prisma.teamMembership.delete({ where: { id: membership.id } });
    await recordAuditEvent(req, { action: leaving ? 'team.left' : 'team.member_removed', entityType: 'Team', entityId: team.id, metadata: { userId: parsed.data.userId } });
    // The removed person loses the channel; everyone else sees the new member count.
    void notifyTeamChannelChanged(organizationId, team.id, [parsed.data.userId]);
    return res.json({ ok: true });
  } catch (error) {
    console.error('Error in DELETE /api/app/teams/:id/members/:userId:', error);
    return res.status(500).json({ message: 'Failed to remove team member' });
  }
});

export default router;
