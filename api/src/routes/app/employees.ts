import express from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { requireRole } from '../../middleware/auth';
import { recordAuditEvent } from '../../services/AuditEventService';
import {
  confirmOwnJoiningDate,
  EmployeeError,
  PEOPLE_ADMIN_ROLES,
  createJoinLink,
  listJoinLinks,
  markReviewed,
  revokeJoinLink,
  saveOwnJob,
  PERSONAL_SELECT,
  cancelJoiningLink,
  createEmployeeWithJoiningLink,
  getEmployee,
  isPeopleAdmin,
  listEmployees,
  resendJoiningLink,
  savePersonal,
  suggestEmployeeCode,
  toPersonal,
  updateEmployeeJob,
} from '../../services/EmployeeService';
import { notify } from '../../services/NotificationService';
import { daySchema } from '../../services/SchedulingService';
import { todayIn } from '../../services/LeaveService';
import { createEmployeeSchema, text, updateEmployeeSchema } from '../../services/hrSchemas';

// Employees: the company's record of each person (docs/15_HR_DATA_MODEL.md). Everyone can read
// the directory and org chart (job facts only); people admins (owner, admin, HR) add employees,
// send joining links and edit job facts; each person maintains their own personal details.

const router = express.Router();

const idParams = z.object({ id: z.string().uuid('Invalid employee ID format') });
const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(['INVITED', 'ACTIVE', 'NOTICE', 'EXITED']).optional(),
  needsReview: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
});

const joinLinkSchema = z
  .object({
    // Optional: People shows "Join link · <date>" when it's left out.
    label: z.string().trim().max(80).optional(),
    // A join link is short-lived on purpose (D37): at most 3 days, so a link posted in a group
    // can't keep working for weeks after the batch has joined.
    expiresInDays: z.number().int().min(1).max(3, 'A join link works for at most 3 days').optional().default(3),
    maxUses: z.number().int().min(1).max(5000).nullish(),
  })
  .strict();

const ownJobSchema = z
  .object({
    employeeCode: text(40).regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/, 'Use letters, numbers and - _ . /').nullish(),
    designation: text(120).nullish(),
    departmentId: z.string().uuid().nullish(),
    managerId: z.string().uuid().nullish(),
    locationId: z.string().uuid().nullish(),
    employmentType: z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN', 'CONSULTANT']).optional(),
    joiningDate: daySchema.optional(),
    teamIds: z.array(z.string().uuid()).max(5).optional(),
  })
  .strict();

const phone = z.string().trim().regex(/^\+?[0-9 ()-]{7,20}$/, 'Enter a full phone number').refine((v) => v.replace(/\D/g, '').length >= 10, 'Enter a full phone number with at least 10 digits');
const personalSchema = z
  .object({
    phone: phone.nullish(),
    personalEmail: z.string().trim().toLowerCase().email('Enter a valid email').max(254).nullish(),
    dateOfBirth: daySchema.nullish(),
    pronouns: text(40).nullish(),
    bio: text(500).nullish(),
    skills: z.array(text(40).min(1)).max(20).optional(),
    currentAddress: text(400).nullish(),
    emergencyContactName: text(120).nullish(),
    emergencyContactPhone: phone.nullish(),
    emergencyContactRelation: text(60).nullish(),
  })
  .strict()
  .refine((v) => !v.dateOfBirth || v.dateOfBirth < new Date().toISOString().slice(0, 10), { message: 'Date of birth must be in the past', path: ['dateOfBirth'] });

const reportSchema = z.object({ message: text(1000).min(1, 'Tell HR what is wrong') }).strict();

const badRequest = (res: express.Response, error: z.ZodError) => res.status(400).json({ message: error.issues[0]?.message ?? 'Validation Error', errors: error.issues });

const fail = (res: express.Response, error: unknown, where: string, message: string) => {
  if (error instanceof EmployeeError) return res.status(error.status).json({ message: error.message, code: error.code });
  console.error(`Error in ${where}:`, error);
  return res.status(500).json({ message });
};

/** The caller's own employee record id (every member has one). */
const myEmployeeId = async (organizationId: string, userId: string) =>
  (await prisma.employeeProfile.findUnique({ where: { organizationId_userId: { organizationId, userId } }, select: { id: true } }))?.id ?? null;

/**
 * @swagger
 * /api/app/employees:
 *   get:
 *     summary: The company directory — everyone's job facts (never personal details). Exited
 *       people are hidden unless status=EXITED. People admins also see each invited person's
 *       joining-link state.
 *     tags: [Employees]
 *     parameters:
 *       - { in: query, name: q, schema: { type: string }, description: Name, email, employee ID or designation }
 *       - { in: query, name: status, schema: { type: string, enum: [INVITED, ACTIVE, NOTICE, EXITED] } }
 *     responses:
 *       200: { description: "{ employees, canManage }" }
 */
router.get('/', async (req, res) => {
  const parsed = listQuery.safeParse(req.query);
  if (!parsed.success) return badRequest(res, parsed.error);
  const { organizationId, role } = req.user!;
  try {
    const employees = await listEmployees(organizationId, { ...parsed.data, includeInvites: isPeopleAdmin(role) });
    return res.json({ employees, canManage: isPeopleAdmin(role) });
  } catch (error) {
    return fail(res, error, 'GET /api/app/employees', 'Failed to load people');
  }
});

/**
 * @swagger
 * /api/app/employees/next-code:
 *   get:
 *     summary: The next free employee ID in the company's own pattern (EMP-0141 → EMP-0142)
 *     tags: [Employees]
 *     responses:
 *       200: { description: "{ code }" }
 *       403: { description: Not a people admin }
 */
router.get('/next-code', requireRole(...PEOPLE_ADMIN_ROLES), async (req, res) => {
  try {
    return res.json({ code: await suggestEmployeeCode(req.user!.organizationId) });
  } catch (error) {
    return fail(res, error, 'GET /api/app/employees/next-code', 'Failed to suggest an employee ID');
  }
});

/**
 * @swagger
 * /api/app/employees/me:
 *   get:
 *     summary: Your own record, your personal details and your first-week checklist
 *     tags: [Employees]
 *     responses:
 *       200: { description: "{ employee, personal, checklist }" }
 */
router.get('/me', async (req, res) => {
  const { id: userId, organizationId } = req.user!;
  try {
    const id = await myEmployeeId(organizationId, userId);
    if (!id) return res.status(404).json({ message: 'You have no employee record in this workspace yet.' });
    const [employee, personal, teamCount, prefs, self] = await Promise.all([
      getEmployee(organizationId, id),
      prisma.employeePersonal.findFirst({ where: { employeeId: id, organizationId }, select: PERSONAL_SELECT }),
      prisma.teamMembership.count({ where: { userId, team: { organizationId } } }),
      prisma.userPreference.findUnique({ where: { organizationId_userId: { organizationId, userId } }, select: { id: true } }),
      prisma.employeeProfile.findFirst({ where: { id, organizationId }, select: { needsReview: true, joinedViaInvitationId: true } }),
    ]);
    const managerUserId = employee?.manager?.userId ?? null;
    const [metManager, saidHi] = await Promise.all([
      // Done once there's a meeting with the manager on either person's calendar.
      managerUserId
        ? prisma.calendarEntry.count({
            where: {
              organizationId,
              kind: 'MEETING',
              OR: [
                { createdById: userId, attendees: { some: { userId: managerUserId } } },
                { createdById: managerUserId, attendees: { some: { userId } } },
              ],
            },
          })
        : Promise.resolve(0),
      prisma.message.count({ where: { organizationId, authorId: userId, conversation: { kind: 'TEAM' } } }),
    ]);
    const checklist = [
      { key: 'teams', done: teamCount > 0 },
      { key: 'profile', done: !!personal?.emergencyContactPhone },
      { key: 'workingHours', done: !!prefs },
      ...(managerUserId ? [{ key: 'meetManager', done: metManager > 0 }] : []),
      ...(teamCount > 0 ? [{ key: 'sayHi', done: saidHi > 0 }] : []),
    ];
    // Joined by a company join link and not reviewed yet: they fill in their own job details.
    const canEditJob = !!self?.needsReview && !!self.joinedViaInvitationId;
    return res.json({ employee, personal: toPersonal(personal), checklist, canEditJob });
  } catch (error) {
    return fail(res, error, 'GET /api/app/employees/me', 'Failed to load your profile');
  }
});

/**
 * @swagger
 * /api/app/employees/me/personal:
 *   put:
 *     summary: Save your own personal details (phone, emergency contact, birthday…). Only you
 *       and people admins can read them.
 *     tags: [Employees]
 *     responses:
 *       200: { description: "{ personal }" }
 *       400: { description: Validation error }
 */
router.put('/me/personal', async (req, res) => {
  const parsed = personalSchema.safeParse(req.body ?? {});
  if (!parsed.success) return badRequest(res, parsed.error);
  const { id: userId, organizationId } = req.user!;
  try {
    const id = await myEmployeeId(organizationId, userId);
    if (!id) return res.status(404).json({ message: 'You have no employee record in this workspace yet.' });
    const personal = await savePersonal(organizationId, id, parsed.data);
    return res.json({ personal });
  } catch (error) {
    return fail(res, error, 'PUT /api/app/employees/me/personal', 'Failed to save your details');
  }
});

/**
 * @swagger
 * /api/app/employees/me/report:
 *   post:
 *     summary: '"Something wrong? Tell HR" — notifies whoever sent your joining link (or the
 *       people admins) about a mistake in your job details'
 *     tags: [Employees]
 *     responses:
 *       201: { description: Sent }
 */
router.post('/me/report', async (req, res) => {
  const parsed = reportSchema.safeParse(req.body ?? {});
  if (!parsed.success) return badRequest(res, parsed.error);
  const { id: userId, organizationId } = req.user!;
  try {
    const me = await prisma.employeeProfile.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { id: true, firstName: true, lastName: true, invitations: { where: { acceptedById: userId }, take: 1, select: { invitedById: true } } },
    });
    if (!me) return res.status(404).json({ message: 'You have no employee record in this workspace yet.' });
    let recipients = me.invitations.map((i) => i.invitedById);
    if (!recipients.length) {
      recipients = (
        await prisma.organizationMembership.findMany({ where: { organizationId, isActive: true, role: { in: ['HR', 'OWNER'] } }, select: { userId: true }, take: 5 })
      ).map((m) => m.userId);
    }
    const name = [me.firstName, me.lastName].filter(Boolean).join(' ');
    await Promise.all(
      recipients
        .filter((r) => r !== userId)
        .map((r) => notify({ organizationId, userId: r, kind: 'employee.details_reported', title: `${name} says their job details need a fix`, body: parsed.data.message, entityType: 'EmployeeProfile', entityId: me.id })),
    );
    return res.status(201).json({ ok: true });
  } catch (error) {
    return fail(res, error, 'POST /api/app/employees/me/report', 'Failed to tell HR');
  }
});

/**
 * @swagger
 * /api/app/employees/me/job:
 *   put:
 *     summary: Fill in your own job details (employee ID, designation, department, manager, office,
 *       teams) — only after joining through a company join link and until HR reviews them
 *     tags: [Employees]
 *     responses:
 *       200: { description: "{ employee }" }
 *       403: { description: Job details are set by HR }
 *       409: { description: Employee ID already in use }
 */
router.put('/me/job', async (req, res) => {
  const parsed = ownJobSchema.safeParse(req.body ?? {});
  if (!parsed.success) return badRequest(res, parsed.error);
  try {
    const employee = await saveOwnJob(req.user!.organizationId, req.user!.id, parsed.data);
    await recordAuditEvent(req, { action: 'employee.self_job_saved', entityType: 'EmployeeProfile', entityId: employee.id, metadata: { fields: Object.keys(parsed.data) } });
    return res.json({ employee });
  } catch (error) {
    return fail(res, error, 'PUT /api/app/employees/me/job', 'Failed to save your job details');
  }
});

const joiningDateSchema = z.object({ joiningDate: daySchema.refine((d) => d >= '1950-01-01', 'Pick your real first day') }).strict();

/**
 * @swagger
 * /api/app/employees/me/joining-date:
 *   put:
 *     summary: Tell Skedula your real first day at the company — once, when your record was made
 *       automatically (owner, invite, join link). Drives leave proration and work anniversaries.
 *       A member's answer waits for HR's review.
 *     tags: [Employees]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema: { type: object, required: [joiningDate], properties: { joiningDate: { type: string, example: '2021-04-12' } } }
 *     responses:
 *       200: { description: "{ employee }" }
 *       400: { description: In the future, or not a date }
 *       403: { description: Already confirmed — HR changes it now }
 */
router.put('/me/joining-date', async (req, res) => {
  const parsed = joiningDateSchema.safeParse(req.body ?? {});
  if (!parsed.success) return badRequest(res, parsed.error);
  try {
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: req.user!.organizationId }, select: { timezone: true } });
    const employee = await confirmOwnJoiningDate(req.user!.organizationId, req.user!.id, req.user!.role, parsed.data.joiningDate, todayIn(org.timezone));
    await recordAuditEvent(req, { action: 'employee.joining_date_confirmed', entityType: 'EmployeeProfile', entityId: employee.id, metadata: { joiningDate: parsed.data.joiningDate } });
    return res.json({ employee });
  } catch (error) {
    return fail(res, error, 'PUT /api/app/employees/me/joining-date', 'Failed to save your joining date');
  }
});

/**
 * @swagger
 * /api/app/employees/join-links:
 *   get:
 *     summary: Open company join links, with how many joined and how many wait for review (people admins)
 *     tags: [Employees]
 *     responses:
 *       200: { description: "{ links }" }
 *   post:
 *     summary: Make a company join link to post in a group — anyone on the company domain who opens it
 *       joins and fills in their own job details for HR to review. Returns the URL once.
 *     tags: [Employees]
 *     responses:
 *       201: { description: "{ link, url }" }
 */
router.get('/join-links', requireRole(...PEOPLE_ADMIN_ROLES), async (req, res) => {
  try {
    return res.json({ links: await listJoinLinks(req.user!.organizationId) });
  } catch (error) {
    return fail(res, error, 'GET /api/app/employees/join-links', 'Failed to load join links');
  }
});

router.post('/join-links', requireRole(...PEOPLE_ADMIN_ROLES), async (req, res) => {
  const parsed = joinLinkSchema.safeParse(req.body ?? {});
  if (!parsed.success) return badRequest(res, parsed.error);
  try {
    const result = await createJoinLink(req.user!, parsed.data);
    await recordAuditEvent(req, { action: 'join_link.created', entityType: 'Invitation', entityId: result.link.id, metadata: { label: parsed.data.label, maxUses: parsed.data.maxUses ?? null } });
    return res.status(201).json(result);
  } catch (error) {
    return fail(res, error, 'POST /api/app/employees/join-links', 'Failed to make the link');
  }
});

/**
 * @swagger
 * /api/app/employees/join-links/{id}:
 *   delete:
 *     summary: Stop a company join link (people who joined stay)
 *     tags: [Employees]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: Stopped }
 *       404: { description: Not found }
 */
router.delete('/join-links/:id', requireRole(...PEOPLE_ADMIN_ROLES), async (req, res) => {
  const parsed = idParams.safeParse(req.params);
  if (!parsed.success) return badRequest(res, parsed.error);
  try {
    await revokeJoinLink(req.user!.organizationId, parsed.data.id);
    await recordAuditEvent(req, { action: 'join_link.revoked', entityType: 'Invitation', entityId: parsed.data.id });
    return res.json({ ok: true });
  } catch (error) {
    return fail(res, error, 'DELETE /api/app/employees/join-links/:id', 'Failed to stop the link');
  }
});

/**
 * @swagger
 * /api/app/employees:
 *   post:
 *     summary: Add an employee and send their joining link (people admins). Creates the
 *       record (status INVITED), a single-use link for their work email (14 days) and the teams
 *       it adds them to — in one transaction. The link URL is returned only here.
 *     tags: [Employees]
 *     responses:
 *       201: { description: "{ employee, invitation, url }" }
 *       400: { description: Validation error, wrong email domain, or a department/manager/team not in this company }
 *       403: { description: Not a people admin, or adding an admin without being the owner }
 *       409: { description: Email or employee ID already in use }
 */
router.post('/', requireRole(...PEOPLE_ADMIN_ROLES), async (req, res) => {
  const parsed = createEmployeeSchema.safeParse(req.body ?? {});
  if (!parsed.success) return badRequest(res, parsed.error);
  try {
    const result = await createEmployeeWithJoiningLink(req.user!, parsed.data);
    await recordAuditEvent(req, {
      action: 'employee.created',
      entityType: 'EmployeeProfile',
      entityId: result.employee.id,
      metadata: { email: result.employee.workEmail, role: parsed.data.role, teams: parsed.data.teamIds.length },
    });
    return res.status(201).json(result);
  } catch (error) {
    return fail(res, error, 'POST /api/app/employees', 'Failed to add the employee');
  }
});

/**
 * @swagger
 * /api/app/employees/{id}:
 *   get:
 *     summary: One employee's job facts; their personal details too when it's you or you're a
 *       people admin
 *     tags: [Employees]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: "{ employee, personal? }" }
 *       404: { description: Not found (or another company's) }
 */
router.get('/:id', async (req, res) => {
  const parsed = idParams.safeParse(req.params);
  if (!parsed.success) return badRequest(res, parsed.error);
  const { id: userId, organizationId, role } = req.user!;
  try {
    const employee = await getEmployee(organizationId, parsed.data.id);
    if (!employee) return res.status(404).json({ message: 'Employee not found' });
    const mayReadPersonal = employee.userId === userId || isPeopleAdmin(role);
    if (!mayReadPersonal) return res.json({ employee });
    const personal = await prisma.employeePersonal.findFirst({ where: { employeeId: employee.id, organizationId }, select: PERSONAL_SELECT });
    return res.json({ employee, personal: toPersonal(personal) });
  } catch (error) {
    return fail(res, error, 'GET /api/app/employees/:id', 'Failed to load the employee');
  }
});

/**
 * @swagger
 * /api/app/employees/{id}:
 *   patch:
 *     summary: Edit job facts — designation, department, manager (no reporting loops),
 *       office, employment type, employee ID, dates (people admins)
 *     tags: [Employees]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: "{ employee }" }
 *       400: { description: Validation error or a reporting loop }
 *       404: { description: Not found }
 *       409: { description: Employee ID already in use }
 */
router.patch('/:id', requireRole(...PEOPLE_ADMIN_ROLES), async (req, res) => {
  const params = idParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  const body = updateEmployeeSchema.safeParse(req.body ?? {});
  if (!body.success) return badRequest(res, body.error);
  try {
    const employee = await updateEmployeeJob(req.user!.organizationId, params.data.id, body.data);
    await recordAuditEvent(req, { action: 'employee.updated', entityType: 'EmployeeProfile', entityId: employee.id, metadata: { fields: Object.keys(body.data) } });
    return res.json({ employee });
  } catch (error) {
    return fail(res, error, 'PATCH /api/app/employees/:id', 'Failed to update the employee');
  }
});

/**
 * @swagger
 * /api/app/employees/{id}/joining-link:
 *   post:
 *     summary: Resend — a new joining link (the old one stops working; same teams and role)
 *     tags: [Employees]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       201: { description: "{ invitation, url }" }
 *       404: { description: Not found }
 *       409: { description: Already joined }
 *   delete:
 *     summary: Cancel the open joining link. The employee record stays.
 *     tags: [Employees]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: Cancelled }
 *       404: { description: Not found }
 *       409: { description: No open link }
 */
/**
 * @swagger
 * /api/app/employees/{id}/review:
 *   post:
 *     summary: Confirm details someone entered themselves after a join link (people admins).
 *       Correct them first with PATCH if needed; afterwards only HR changes them.
 *     tags: [Employees]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: Reviewed }
 *       404: { description: Not found }
 *       409: { description: Already reviewed }
 */
router.post('/:id/review', requireRole(...PEOPLE_ADMIN_ROLES), async (req, res) => {
  const parsed = idParams.safeParse(req.params);
  if (!parsed.success) return badRequest(res, parsed.error);
  try {
    await markReviewed(req.user!.organizationId, parsed.data.id);
    await recordAuditEvent(req, { action: 'employee.reviewed', entityType: 'EmployeeProfile', entityId: parsed.data.id });
    return res.json({ ok: true });
  } catch (error) {
    return fail(res, error, 'POST /api/app/employees/:id/review', 'Failed to confirm the details');
  }
});

router.post('/:id/joining-link', requireRole(...PEOPLE_ADMIN_ROLES), async (req, res) => {
  const parsed = idParams.safeParse(req.params);
  if (!parsed.success) return badRequest(res, parsed.error);
  try {
    const result = await resendJoiningLink(req.user!, parsed.data.id);
    await recordAuditEvent(req, { action: 'employee.link_resent', entityType: 'EmployeeProfile', entityId: parsed.data.id });
    return res.status(201).json(result);
  } catch (error) {
    return fail(res, error, 'POST /api/app/employees/:id/joining-link', 'Failed to resend the link');
  }
});

router.delete('/:id/joining-link', requireRole(...PEOPLE_ADMIN_ROLES), async (req, res) => {
  const parsed = idParams.safeParse(req.params);
  if (!parsed.success) return badRequest(res, parsed.error);
  try {
    await cancelJoiningLink(req.user!.organizationId, parsed.data.id);
    await recordAuditEvent(req, { action: 'employee.link_cancelled', entityType: 'EmployeeProfile', entityId: parsed.data.id });
    return res.json({ ok: true });
  } catch (error) {
    return fail(res, error, 'DELETE /api/app/employees/:id/joining-link', 'Failed to cancel the link');
  }
});

export default router;
