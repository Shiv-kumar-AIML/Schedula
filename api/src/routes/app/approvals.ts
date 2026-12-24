import express from 'express';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { calendarLimiter } from '../../middleware/rateLimiters';
import { recordAuditEvent } from '../../services/AuditEventService';
import { pushCards } from '../../services/ChatService';
import { APPROVAL_ACTIONS, approve, propose, toApprovalDto } from '../../services/ApprovalService';

// Pimon's approval flow (docs/06 "Approval flow"). Pimon (internal key + acting user) may only
// PROPOSE; confirming or cancelling needs the person's own session in the app. Mounted behind
// authenticateUser at /approvals.

const router = express.Router();

const uuid = z.string().uuid();
const proposeSchema = z
  .object({
    action: z.string().refine((a) => APPROVAL_ACTIONS.includes(a), 'Unknown action'),
    conversationId: uuid,
    payload: z.unknown(),
  })
  .strict();

const fail = (res: Response, error: unknown, route: string) => {
  console.error(`Error in ${route}:`, error);
  return res.status(500).json({ message: 'Failed to handle the approval' });
};

/**
 * @swagger
 * /api/app/approvals:
 *   post:
 *     summary: Pimon proposes a change (validated now, run only after the person confirms in the app)
 *     tags: [Approvals]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [action, conversationId, payload]
 *             properties:
 *               action: { type: string, enum: [calendar_entry.create] }
 *               conversationId: { type: string, format: uuid }
 *               payload: { type: object, description: "Same body as the action's own route (e.g. POST /calendar/entries)" }
 *     responses:
 *       201: { description: "{ approval: { id, summary, details, status: PENDING, expiresAt, … } }" }
 *       400: { description: The proposal is invalid (the message says why) }
 *   get:
 *     summary: Your approvals in one Pimon conversation (to show the cards again after a reload)
 *     tags: [Approvals]
 *     parameters:
 *       - { in: query, name: conversationId, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: "{ approvals: [...] }, oldest first" }
 */
router.post('/', calendarLimiter, async (req, res) => {
  const parsed = proposeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message ?? 'Validation Error', errors: parsed.error.issues });
  const { id, organizationId } = req.user!;
  try {
    const result = await propose(organizationId, id, parsed.data.conversationId, parsed.data.action, parsed.data.payload);
    if (!result.ok) return res.status(400).json({ message: result.message });
    await recordAuditEvent(req, { action: 'approval.proposed', entityType: 'ApprovalRequest', entityId: result.approval.id, metadata: { action: parsed.data.action } });
    return res.status(201).json({ approval: toApprovalDto(result.approval) });
  } catch (error) {
    return fail(res, error, 'POST /api/app/approvals');
  }
});

router.get('/', async (req, res) => {
  const conversationId = uuid.safeParse(req.query.conversationId);
  if (!conversationId.success) return res.status(400).json({ message: 'conversationId must be a UUID' });
  const { id, organizationId } = req.user!;
  try {
    const approvals = await prisma.approvalRequest.findMany({
      where: { organizationId, requesterId: id, conversationId: conversationId.data },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });
    return res.json({ approvals: approvals.map(toApprovalDto) });
  } catch (error) {
    return fail(res, error, 'GET /api/app/approvals');
  }
});

/** The caller's own approval, from their own session only. Another person's (or org's) → 404. */
async function ownApproval(req: Request, res: Response) {
  if (req.user!.source === 'pimon') {
    res.status(403).json({ message: 'Only the person can confirm or cancel this, in the app.' });
    return null;
  }
  const parsedId = uuid.safeParse(req.params.id);
  if (!parsedId.success) {
    res.status(400).json({ message: 'Invalid approval ID format' });
    return null;
  }
  const approval = await prisma.approvalRequest.findFirst({ where: { id: parsedId.data, organizationId: req.user!.organizationId, requesterId: req.user!.id } });
  if (!approval) {
    res.status(404).json({ message: 'Approval not found' });
    return null;
  }
  return approval;
}

/**
 * @swagger
 * /api/app/approvals/{id}/approve:
 *   post:
 *     summary: Confirm — re-validates and runs it once (a repeat returns the same outcome). Never with the internal key.
 *     tags: [Approvals]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: "{ approval } with status APPROVED and resultText" }
 *       403: { description: Called by Pimon instead of the person }
 *       404: { description: Not yours }
 *       409: { description: Already cancelled/failed, or no longer valid (nothing changed) }
 *       410: { description: Expired (15 minutes) }
 * /api/app/approvals/{id}/reject:
 *   post:
 *     summary: Cancel — nothing happens
 *     tags: [Approvals]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: "{ approval } with status REJECTED" }
 *       409: { description: Already decided }
 */
router.post('/:id/approve', calendarLimiter, async (req, res) => {
  try {
    const approval = await ownApproval(req, res);
    if (!approval) return;
    const result = await approve(req, approval);
    await recordAuditEvent(req, { action: 'approval.decided', entityType: 'ApprovalRequest', entityId: approval.id, metadata: { decision: 'approve', status: result.approval?.status ?? null } });
    // Proposed in a team chat: everyone there sees how it ended (D47).
    await pushCards(approval.organizationId, { approvalId: approval.id });
    return res.status(result.status).json({
      approval: result.approval ? toApprovalDto(result.approval) : null,
      ...(result.message ? { message: result.message } : {}),
      // Shown once to the person who confirmed (e.g. a joining link); never stored.
      ...(result.reveal ? { reveal: result.reveal } : {}),
    });
  } catch (error) {
    return fail(res, error, 'POST /api/app/approvals/:id/approve');
  }
});

router.post('/:id/reject', async (req, res) => {
  try {
    const approval = await ownApproval(req, res);
    if (!approval) return;
    const updated = await prisma.approvalRequest.updateMany({ where: { id: approval.id, status: 'PENDING' }, data: { status: 'REJECTED', decidedAt: new Date() } });
    const now = await prisma.approvalRequest.findUnique({ where: { id: approval.id } });
    if (updated.count !== 1) return res.status(409).json({ approval: now ? toApprovalDto(now) : null, message: 'This was already decided.' });
    await recordAuditEvent(req, { action: 'approval.decided', entityType: 'ApprovalRequest', entityId: approval.id, metadata: { decision: 'reject' } });
    await pushCards(approval.organizationId, { approvalId: approval.id });
    return res.json({ approval: toApprovalDto(now!) });
  } catch (error) {
    return fail(res, error, 'POST /api/app/approvals/:id/reject');
  }
});

export default router;
