import express from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { MANAGER_ROLES, requireRole } from '../../middleware/auth';
import { recordAuditEvent } from '../../services/AuditEventService';
import { getTeam, isActiveOrganizationMember, listTeams } from '../../services/TeamService';

const router = express.Router();

const teamParamsSchema = z.object({ id: z.string().uuid('Invalid team ID format') });

const listQuerySchema = z.object({
  mine: z.enum(['true', 'false']).optional(),
});

const createTeamSchema = z.object({
  name: z.string().trim().min(1, 'Team name is required').max(80),
  description: z.string().trim().max(500).nullish(),
});

const addMemberSchema = z.object({
  userId: z.string().uuid('Invalid user ID format'),
  role: z.enum(['LEAD', 'MEMBER']).optional().default('MEMBER'),
});

/**
 * @swagger
 * /api/app/teams:
 *   get:
 *     summary: List the organization's teams (mine=true → only teams the user belongs to)
 *     tags: [Teams]
 *     parameters:
 *       - in: query
 *         name: mine
 *         schema: { type: string, enum: ['true', 'false'] }
 *     responses:
 *       200: { description: Teams with member counts and leads }
 *       401: { description: Unauthorized }
 */
router.get('/', async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  try {
    const { id, organizationId } = req.user!;
    const teams = await listTeams(organizationId, parsed.data.mine === 'true' ? { memberUserId: id } : {});
    return res.json({ teams });
  } catch (error) {
    console.error('Error in GET /api/app/teams:', error);
    return res.status(500).json({ message: 'Failed to load teams' });
  }
});

/**
 * @swagger
 * /api/app/teams:
 *   post:
 *     summary: Create a team (owner, admin or manager); the creator becomes its lead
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
 *     responses:
 *       201: { description: Team created }
 *       400: { description: Validation error }
 *       403: { description: Role not allowed }
 *       409: { description: A team with this name already exists }
 */
router.post('/', requireRole(...MANAGER_ROLES), async (req, res) => {
  const parsed = createTeamSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  const { id: userId, organizationId } = req.user!;

  try {
    const team = await prisma.team.create({
      data: {
        organizationId,
        name: parsed.data.name,
        description: parsed.data.description ?? null,
        members: { create: { userId, role: 'LEAD' } },
      },
      select: { id: true, name: true, description: true },
    });
    await recordAuditEvent(req, { action: 'team.created', entityType: 'Team', entityId: team.id });
    return res.status(201).json({ team });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return res.status(409).json({ message: 'A team with this name already exists.' });
    }
    console.error('Error in POST /api/app/teams:', error);
    return res.status(500).json({ message: 'Failed to create team' });
  }
});

/**
 * @swagger
 * /api/app/teams/{id}:
 *   get:
 *     summary: One team with its members (name, email, timezone, team role)
 *     tags: [Teams]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *     responses:
 *       200: { description: Team details }
 *       400: { description: Invalid id }
 *       404: { description: Not found in this organization }
 */
router.get('/:id', async (req, res) => {
  const parsed = teamParamsSchema.safeParse(req.params);
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  try {
    const team = await getTeam(req.user!.organizationId, parsed.data.id);
    if (!team) return res.status(404).json({ message: 'Team not found' });
    return res.json({ team });
  } catch (error) {
    console.error('Error in GET /api/app/teams/:id:', error);
    return res.status(500).json({ message: 'Failed to load team' });
  }
});

/**
 * @swagger
 * /api/app/teams/{id}/members:
 *   post:
 *     summary: Add an organization member to a team (owner, admin or manager)
 *     tags: [Teams]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [userId]
 *             properties:
 *               userId: { type: string, format: uuid }
 *               role: { type: string, enum: [LEAD, MEMBER] }
 *     responses:
 *       201: { description: Member added }
 *       400: { description: Validation error or user not in this organization }
 *       404: { description: Team not found }
 *       409: { description: Already a member }
 */
router.post('/:id/members', requireRole(...MANAGER_ROLES), async (req, res) => {
  const params = teamParamsSchema.safeParse(req.params);
  const body = addMemberSchema.safeParse(req.body);
  if (!params.success || !body.success) {
    return res.status(400).json({ message: 'Validation Error', errors: [...(params.error?.issues ?? []), ...(body.error?.issues ?? [])] });
  }
  const { organizationId } = req.user!;

  try {
    const team = await prisma.team.findFirst({ where: { id: params.data.id, organizationId }, select: { id: true } });
    if (!team) return res.status(404).json({ message: 'Team not found' });
    if (!(await isActiveOrganizationMember(organizationId, body.data.userId))) {
      return res.status(400).json({ message: 'That person is not a member of this organization.' });
    }

    await prisma.teamMembership.create({ data: { teamId: team.id, userId: body.data.userId, role: body.data.role } });
    await recordAuditEvent(req, { action: 'team.member_added', entityType: 'Team', entityId: team.id, metadata: { userId: body.data.userId } });
    return res.status(201).json({ team: await getTeam(organizationId, team.id) });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return res.status(409).json({ message: 'That person is already on this team.' });
    }
    console.error('Error in POST /api/app/teams/:id/members:', error);
    return res.status(500).json({ message: 'Failed to add team member' });
  }
});

export default router;
