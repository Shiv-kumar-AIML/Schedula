import express from 'express';
import { z } from 'zod';
import { recordAuditEvent } from '../../services/AuditEventService';
import {
  LeaveError,
  adjustBalance,
  adjustSchema,
  applyLeave,
  applySchema,
  archiveLeaveType,
  cancelLeave,
  countApprovals,
  createLeaveType,
  decideLeave,
  leaveTypeSchema,
  ledgerFor,
  listBalances,
  listLeaveTypes,
  listRequests,
  quoteLeave,
  updateLeaveType,
} from '../../services/LeaveService';

// Leave (docs/18_LEAVE.md). Every rule lives in services/LeaveService.ts; these routes validate
// and translate. Mounted behind authenticateUser.
const router = express.Router();

const idParams = z.object({ id: z.string().uuid('Invalid ID format') });
const listQuery = z.object({ view: z.enum(['mine', 'approvals', 'team', 'all']).default('mine') }).strict();
const balanceQuery = z.object({ employeeId: z.string().uuid().optional() }).strict();
const ledgerQuery = z.object({ leaveTypeId: z.string().uuid(), employeeId: z.string().uuid().optional() }).strict();
const typesQuery = z.object({ all: z.enum(['true', 'false']).optional() }).strict();
const decisionSchema = z.object({ approve: z.boolean(), note: z.string().trim().max(500).nullish() }).strict();
const archiveSchema = z.object({ archived: z.boolean() }).strict();

const badRequest = (res: express.Response, error: z.ZodError) => res.status(400).json({ message: error.issues[0]?.message ?? 'Validation Error', errors: error.issues });
const fail = (res: express.Response, error: unknown, where: string) => {
  if (error instanceof LeaveError) return res.status(error.status).json({ message: error.message, ...(error.code ? { code: error.code } : {}) });
  console.error(`Error in ${where}:`, error);
  return res.status(500).json({ message: 'Something went wrong with leave. Try again.' });
};

/**
 * @swagger
 * /api/app/leave/types:
 *   get:
 *     summary: The company's leave types and their rules (everyone). People admins may add ?all=true for archived ones too.
 *     tags: [Leave]
 *     responses:
 *       200: { description: "{ leaveTypes }" }
 *   post:
 *     summary: Add a leave type with its rules — allowance, how it's credited (yearly, monthly, quarterly, half-yearly, manual), probation, sandwich rule, per-period limit, notice, half days, approval (people admins)
 *     tags: [Leave]
 *     responses:
 *       201: { description: "{ leaveType }" }
 *       400: { description: Validation error }
 *       403: { description: Not HR, admin or owner }
 *       409: { description: Code already used }
 */
router.get('/types', async (req, res) => {
  const q = typesQuery.safeParse(req.query);
  if (!q.success) return badRequest(res, q.error);
  try {
    return res.json({ leaveTypes: await listLeaveTypes(req.user!, q.data.all === 'true') });
  } catch (error) {
    return fail(res, error, 'GET /api/app/leave/types');
  }
});

router.post('/types', async (req, res) => {
  const parsed = leaveTypeSchema.safeParse(req.body ?? {});
  if (!parsed.success) return badRequest(res, parsed.error);
  try {
    const leaveType = await createLeaveType(req.user!, parsed.data);
    await recordAuditEvent(req, { action: 'leave_type.created', entityType: 'LeaveType', entityId: leaveType.id, metadata: { name: leaveType.name } });
    return res.status(201).json({ leaveType });
  } catch (error) {
    return fail(res, error, 'POST /api/app/leave/types');
  }
});

/**
 * @swagger
 * /api/app/leave/types/{id}:
 *   put:
 *     summary: Replace a leave type's rules (people admins). Credits already given stay; the new rules apply from now on.
 *     tags: [Leave]
 *     responses:
 *       200: { description: "{ leaveType }" }
 *   patch:
 *     summary: Archive or restore a leave type ({ archived }) — never deleted, so past leave keeps its name
 *     tags: [Leave]
 *     responses:
 *       200: { description: "{ leaveType }" }
 */
router.put('/types/:id', async (req, res) => {
  const params = idParams.safeParse(req.params);
  const parsed = leaveTypeSchema.safeParse(req.body ?? {});
  if (!params.success) return badRequest(res, params.error);
  if (!parsed.success) return badRequest(res, parsed.error);
  try {
    const leaveType = await updateLeaveType(req.user!, params.data.id, parsed.data);
    await recordAuditEvent(req, { action: 'leave_type.updated', entityType: 'LeaveType', entityId: leaveType.id, metadata: { name: leaveType.name } });
    return res.json({ leaveType });
  } catch (error) {
    return fail(res, error, 'PUT /api/app/leave/types/:id');
  }
});

router.patch('/types/:id', async (req, res) => {
  const params = idParams.safeParse(req.params);
  const parsed = archiveSchema.safeParse(req.body ?? {});
  if (!params.success) return badRequest(res, params.error);
  if (!parsed.success) return badRequest(res, parsed.error);
  try {
    const leaveType = await archiveLeaveType(req.user!, params.data.id, parsed.data.archived);
    await recordAuditEvent(req, { action: parsed.data.archived ? 'leave_type.archived' : 'leave_type.restored', entityType: 'LeaveType', entityId: leaveType.id });
    return res.json({ leaveType });
  } catch (error) {
    return fail(res, error, 'PATCH /api/app/leave/types/:id');
  }
});

/**
 * @swagger
 * /api/app/leave/balances:
 *   get:
 *     summary: Leave balances for this leave year — yours, or (people admins, or their manager) an employee's
 *     tags: [Leave]
 *     parameters:
 *       - { in: query, name: employeeId, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: "{ employee, leaveYear, balances: [{ leaveType, credited, carriedForward, used, pending, balance, available, nextCredit }] }" }
 *       404: { description: No employee record, or not someone you may see }
 */
router.get('/balances', async (req, res) => {
  const q = balanceQuery.safeParse(req.query);
  if (!q.success) return badRequest(res, q.error);
  try {
    return res.json(await listBalances(req.user!, q.data.employeeId));
  } catch (error) {
    return fail(res, error, 'GET /api/app/leave/balances');
  }
});

/**
 * @swagger
 * /api/app/leave/ledger:
 *   get:
 *     summary: Every credit, use and adjustment behind one balance this leave year ("why do I have 7.5 days?")
 *     tags: [Leave]
 *     responses:
 *       200: { description: "{ entries: [{ kind, days, note, createdAt }] }" }
 */
router.get('/ledger', async (req, res) => {
  const q = ledgerQuery.safeParse(req.query);
  if (!q.success) return badRequest(res, q.error);
  try {
    return res.json({ entries: await ledgerFor(req.user!, q.data.leaveTypeId, q.data.employeeId) });
  } catch (error) {
    return fail(res, error, 'GET /api/app/leave/ledger');
  }
});

/**
 * @swagger
 * /api/app/leave/quote:
 *   post:
 *     summary: Count a leave and check every rule without applying — days (weekends/holidays excluded, sandwich rule), balance after, approver, and problems
 *     tags: [Leave]
 *     responses:
 *       200: { description: "{ quote: { days, sandwichDays, workingDays, offDays, balanceAfter, approver, problems } }" }
 *       400: { description: Validation error, or the days are all off already }
 */
router.post('/quote', async (req, res) => {
  const parsed = applySchema.safeParse(req.body ?? {});
  if (!parsed.success) return badRequest(res, parsed.error);
  try {
    return res.json({ quote: await quoteLeave(req.user!, parsed.data) });
  } catch (error) {
    return fail(res, error, 'POST /api/app/leave/quote');
  }
});

/**
 * @swagger
 * /api/app/leave/requests:
 *   get:
 *     summary: Leave requests — mine, approvals (waiting for me), team (my direct reports) or all (people admins)
 *     tags: [Leave]
 *     parameters:
 *       - { in: query, name: view, schema: { type: string, enum: [mine, approvals, team, all] } }
 *     responses:
 *       200: { description: "{ requests, approvalsWaiting }" }
 *   post:
 *     summary: Apply for leave. Every rule is checked; it goes to your manager (or HR when you have none), or is approved at once for types that need no approval
 *     tags: [Leave]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [leaveTypeId, startDate, endDate]
 *             properties:
 *               leaveTypeId: { type: string, format: uuid }
 *               startDate: { type: string, example: "2027-01-04" }
 *               endDate: { type: string, example: "2027-01-05" }
 *               startHalf: { type: boolean }
 *               endHalf: { type: boolean }
 *               reason: { type: string }
 *     responses:
 *       201: { description: "{ request }" }
 *       400: { description: A rule refused it (message says which) }
 *       409: { description: You already have leave on one of those days }
 */
router.get('/requests', async (req, res) => {
  const q = listQuery.safeParse(req.query);
  if (!q.success) return badRequest(res, q.error);
  try {
    const [requests, approvalsWaiting] = await Promise.all([listRequests(req.user!, q.data.view), countApprovals(req.user!)]);
    return res.json({ requests, approvalsWaiting });
  } catch (error) {
    return fail(res, error, 'GET /api/app/leave/requests');
  }
});

router.post('/requests', async (req, res) => {
  const parsed = applySchema.safeParse(req.body ?? {});
  if (!parsed.success) return badRequest(res, parsed.error);
  try {
    const request = await applyLeave(req.user!, parsed.data);
    await recordAuditEvent(req, { action: 'leave.applied', entityType: 'LeaveRequest', entityId: request.id, metadata: { days: request.days, type: request.leaveType.name } });
    return res.status(201).json({ request });
  } catch (error) {
    return fail(res, error, 'POST /api/app/leave/requests');
  }
});

/**
 * @swagger
 * /api/app/leave/requests/{id}/decision:
 *   post:
 *     summary: Approve or reject ({ approve, note }) — the person's manager, or HR / admin / owner; never your own
 *     tags: [Leave]
 *     responses:
 *       200: { description: "{ request }" }
 *       403: { description: Not yours to decide }
 *       404: { description: Not found or not visible }
 *       409: { description: Already decided }
 */
router.post('/requests/:id/decision', async (req, res) => {
  const params = idParams.safeParse(req.params);
  const parsed = decisionSchema.safeParse(req.body ?? {});
  if (!params.success) return badRequest(res, params.error);
  if (!parsed.success) return badRequest(res, parsed.error);
  try {
    const request = await decideLeave(req.user!, params.data.id, parsed.data.approve, parsed.data.note);
    await recordAuditEvent(req, { action: parsed.data.approve ? 'leave.approved' : 'leave.rejected', entityType: 'LeaveRequest', entityId: request.id });
    return res.json({ request });
  } catch (error) {
    return fail(res, error, 'POST /api/app/leave/requests/:id/decision');
  }
});

/**
 * @swagger
 * /api/app/leave/requests/{id}/cancel:
 *   post:
 *     summary: Cancel a leave — yours while pending or before it starts; HR / admin / owner any. An approved leave's days come back.
 *     tags: [Leave]
 *     responses:
 *       200: { description: "{ request }" }
 *       403: { description: It has started (ask HR) }
 *       409: { description: Can't be cancelled }
 */
router.post('/requests/:id/cancel', async (req, res) => {
  const params = idParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  try {
    const request = await cancelLeave(req.user!, params.data.id);
    await recordAuditEvent(req, { action: 'leave.cancelled', entityType: 'LeaveRequest', entityId: request.id });
    return res.json({ request });
  } catch (error) {
    return fail(res, error, 'POST /api/app/leave/requests/:id/cancel');
  }
});

/**
 * @swagger
 * /api/app/leave/adjustments:
 *   post:
 *     summary: Add or take off days from someone's balance this leave year, with a reason (people admins) — e.g. comp-off
 *     tags: [Leave]
 *     responses:
 *       201: { description: "{ employee, leaveYear, balances }" }
 */
router.post('/adjustments', async (req, res) => {
  const parsed = adjustSchema.safeParse(req.body ?? {});
  if (!parsed.success) return badRequest(res, parsed.error);
  try {
    const result = await adjustBalance(req.user!, parsed.data);
    await recordAuditEvent(req, { action: 'leave.adjusted', entityType: 'EmployeeProfile', entityId: parsed.data.employeeId, metadata: { leaveTypeId: parsed.data.leaveTypeId, days: parsed.data.days, note: parsed.data.note } });
    return res.status(201).json(result);
  } catch (error) {
    return fail(res, error, 'POST /api/app/leave/adjustments');
  }
});

export default router;
