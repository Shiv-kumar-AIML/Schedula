import express from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { requireRole } from '../../middleware/auth';
import { recordAuditEvent } from '../../services/AuditEventService';
import { PEOPLE_ADMIN_ROLES } from '../../services/EmployeeService';
import { daySchema } from '../../services/SchedulingService';
import { departmentSchema, departmentUpdateSchema, locationSchema, locationUpdateSchema, settingsSchema } from '../../services/hrSchemas';

// The company's structure (docs/15_HR_DATA_MODEL.md): settings HR needs, departments (the org
// chart's tree) and offices. Everyone can read them; people admins change them. The first-run
// "Set up <company>" page is GET /setup.

const router = express.Router();

const idParams = z.object({ id: z.string().uuid('Invalid ID format') });
const badRequest = (res: express.Response, error: z.ZodError) => res.status(400).json({ message: error.issues[0]?.message ?? 'Validation Error', errors: error.issues });
const isUniqueViolation = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
const fail = (res: express.Response, error: unknown, where: string, message: string) => {
  if (isUniqueViolation(error)) return res.status(409).json({ message: 'That name is already used.', code: 'NAME_TAKEN' });
  console.error(`Error in ${where}:`, error);
  return res.status(500).json({ message });
};

const DEPARTMENT_SELECT = {
  id: true,
  name: true,
  code: true,
  parentId: true,
  head: { select: { id: true, firstName: true, lastName: true } },
  _count: { select: { employees: { where: { status: { not: 'EXITED' } } } } },
} satisfies Prisma.DepartmentSelect;

const toDepartment = (d: Prisma.DepartmentGetPayload<{ select: typeof DEPARTMENT_SELECT }>) => ({
  id: d.id,
  name: d.name,
  code: d.code,
  parentId: d.parentId,
  head: d.head ? { id: d.head.id, name: [d.head.firstName, d.head.lastName].filter(Boolean).join(' ') } : null,
  employeeCount: d._count.employees,
});

const LOCATION_SELECT = { id: true, name: true, timezone: true, countryCode: true, city: true } as const;

/** A parent that would put the department inside itself is refused (the DB refuses only self). */
const parentMakesLoop = async (organizationId: string, id: string, parentId: string) => {
  let current: string | null = parentId;
  for (let depth = 0; current && depth < 64; depth += 1) {
    if (current === id) return true;
    const row: { parentId: string | null } | null = await prisma.department.findFirst({ where: { id: current, organizationId }, select: { parentId: true } });
    current = row?.parentId ?? null;
  }
  return false;
};

const refsExist = async (organizationId: string, input: { parentId?: string | null; headId?: string | null }) => {
  if (input.parentId && !(await prisma.department.findFirst({ where: { id: input.parentId, organizationId }, select: { id: true } }))) return 'That parent department doesn’t exist.';
  if (input.headId && !(await prisma.employeeProfile.findFirst({ where: { id: input.headId, organizationId, status: { in: ['ACTIVE', 'NOTICE'] } }, select: { id: true } }))) {
    return 'Pick a head who works here.';
  }
  return null;
};

/**
 * @swagger
 * /api/app/company/setup:
 *   get:
 *     summary: The first-run "Set up your company" state — settings, departments, offices,
 *       whether someone has the HR role, and which of the four steps are done
 *     tags: [Company]
 *     responses:
 *       200: { description: "{ organization, departments, locations, steps }" }
 */
router.get('/setup', async (req, res) => {
  const { organizationId } = req.user!;
  try {
    const [organization, departments, locations, hrCount] = await Promise.all([
      prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true, emailDomain: true, timezone: true, leaveYearStartMonth: true, weekendDays: true } }),
      prisma.department.findMany({ where: { organizationId }, orderBy: { name: 'asc' }, select: DEPARTMENT_SELECT }),
      prisma.workLocation.findMany({ where: { organizationId }, orderBy: { name: 'asc' }, select: LOCATION_SELECT }),
      prisma.organizationMembership.count({ where: { organizationId, isActive: true, role: 'HR' } }),
    ]);
    if (!organization) return res.status(404).json({ message: 'Workspace not found' });
    const steps = {
      basics: true,
      locations: locations.length > 0,
      departments: departments.length > 0,
      // Leave year and an HR person (or the owner deliberately keeping HR to themselves later).
      leaveAndHr: hrCount > 0,
    };
    return res.json({ organization, departments: departments.map(toDepartment), locations, hasHrPerson: hrCount > 0, steps });
  } catch (error) {
    return fail(res, error, 'GET /api/app/company/setup', 'Failed to load the company setup');
  }
});

/**
 * @swagger
 * /api/app/company/settings:
 *   patch:
 *     summary: Company HR settings — timezone, leave year start month, weekend days (people admins)
 *     tags: [Company]
 *     responses:
 *       200: { description: "{ organization }" }
 */
router.patch('/settings', requireRole(...PEOPLE_ADMIN_ROLES), async (req, res) => {
  const parsed = settingsSchema.safeParse(req.body ?? {});
  if (!parsed.success) return badRequest(res, parsed.error);
  try {
    const organization = await prisma.organization.update({
      where: { id: req.user!.organizationId },
      data: parsed.data,
      select: { name: true, emailDomain: true, timezone: true, leaveYearStartMonth: true, weekendDays: true },
    });
    await recordAuditEvent(req, { action: 'company.settings_updated', entityType: 'Organization', entityId: req.user!.organizationId, metadata: parsed.data });
    return res.json({ organization });
  } catch (error) {
    return fail(res, error, 'PATCH /api/app/company/settings', 'Failed to save the settings');
  }
});

/**
 * @swagger
 * /api/app/company/departments:
 *   get:
 *     summary: Departments (flat; parentId makes the tree), with head and headcount
 *     tags: [Company]
 *     responses:
 *       200: { description: "{ departments }" }
 *   post:
 *     summary: Add a department (people admins). Name unique per company, case-insensitive.
 *     tags: [Company]
 *     responses:
 *       201: { description: "{ department }" }
 *       409: { description: Name already used }
 */
router.get('/departments', async (req, res) => {
  try {
    const rows = await prisma.department.findMany({ where: { organizationId: req.user!.organizationId }, orderBy: { name: 'asc' }, select: DEPARTMENT_SELECT });
    return res.json({ departments: rows.map(toDepartment) });
  } catch (error) {
    return fail(res, error, 'GET /api/app/company/departments', 'Failed to load departments');
  }
});

router.post('/departments', requireRole(...PEOPLE_ADMIN_ROLES), async (req, res) => {
  const parsed = departmentSchema.safeParse(req.body ?? {});
  if (!parsed.success) return badRequest(res, parsed.error);
  const { organizationId } = req.user!;
  try {
    const missing = await refsExist(organizationId, parsed.data);
    if (missing) return res.status(400).json({ message: missing });
    const row = await prisma.department.create({ data: { organizationId, ...parsed.data }, select: DEPARTMENT_SELECT });
    await recordAuditEvent(req, { action: 'department.created', entityType: 'Department', entityId: row.id, metadata: { name: row.name } });
    return res.status(201).json({ department: toDepartment(row) });
  } catch (error) {
    return fail(res, error, 'POST /api/app/company/departments', 'Failed to add the department');
  }
});

/**
 * @swagger
 * /api/app/company/departments/{id}:
 *   patch:
 *     summary: Rename, move under another department (no loops) or set its head (people admins)
 *     tags: [Company]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: "{ department }" }
 *       400: { description: Validation error or a loop }
 *       404: { description: Not found }
 *   delete:
 *     summary: Delete an empty department (no people, no sub-departments)
 *     tags: [Company]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: Deleted }
 *       404: { description: Not found }
 *       409: { description: Still has people or sub-departments }
 */
router.patch('/departments/:id', requireRole(...PEOPLE_ADMIN_ROLES), async (req, res) => {
  const params = idParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  const body = departmentUpdateSchema.safeParse(req.body ?? {});
  if (!body.success) return badRequest(res, body.error);
  const { organizationId } = req.user!;
  const { id } = params.data;
  try {
    if (!(await prisma.department.findFirst({ where: { id, organizationId }, select: { id: true } }))) return res.status(404).json({ message: 'Department not found' });
    const missing = await refsExist(organizationId, body.data);
    if (missing) return res.status(400).json({ message: missing });
    if (body.data.parentId && (await parentMakesLoop(organizationId, id, body.data.parentId))) {
      return res.status(400).json({ message: 'A department can’t sit inside itself.', code: 'DEPARTMENT_LOOP' });
    }
    const row = await prisma.department.update({ where: { id }, data: body.data, select: DEPARTMENT_SELECT });
    await recordAuditEvent(req, { action: 'department.updated', entityType: 'Department', entityId: id, metadata: { fields: Object.keys(body.data) } });
    return res.json({ department: toDepartment(row) });
  } catch (error) {
    return fail(res, error, 'PATCH /api/app/company/departments/:id', 'Failed to update the department');
  }
});

router.delete('/departments/:id', requireRole(...PEOPLE_ADMIN_ROLES), async (req, res) => {
  const params = idParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  const { organizationId } = req.user!;
  const { id } = params.data;
  try {
    const row = await prisma.department.findFirst({ where: { id, organizationId }, select: { name: true, _count: { select: { employees: true, children: true } } } });
    if (!row) return res.status(404).json({ message: 'Department not found' });
    if (row._count.employees || row._count.children) {
      return res.status(409).json({ message: 'Move its people and sub-departments first.', code: 'DEPARTMENT_NOT_EMPTY' });
    }
    await prisma.department.delete({ where: { id } });
    await recordAuditEvent(req, { action: 'department.deleted', entityType: 'Department', entityId: id, metadata: { name: row.name } });
    return res.json({ ok: true });
  } catch (error) {
    return fail(res, error, 'DELETE /api/app/company/departments/:id', 'Failed to delete the department');
  }
});

/**
 * @swagger
 * /api/app/company/locations:
 *   get:
 *     summary: Offices (and "Remote")
 *     tags: [Company]
 *     responses:
 *       200: { description: "{ locations }" }
 *   post:
 *     summary: Add an office (people admins)
 *     tags: [Company]
 *     responses:
 *       201: { description: "{ location }" }
 *       409: { description: Name already used }
 */
router.get('/locations', async (req, res) => {
  try {
    const locations = await prisma.workLocation.findMany({ where: { organizationId: req.user!.organizationId }, orderBy: { name: 'asc' }, select: LOCATION_SELECT });
    return res.json({ locations });
  } catch (error) {
    return fail(res, error, 'GET /api/app/company/locations', 'Failed to load offices');
  }
});

router.post('/locations', requireRole(...PEOPLE_ADMIN_ROLES), async (req, res) => {
  const parsed = locationSchema.safeParse(req.body ?? {});
  if (!parsed.success) return badRequest(res, parsed.error);
  const { organizationId } = req.user!;
  try {
    const timezone = parsed.data.timezone ?? (await prisma.organization.findUnique({ where: { id: organizationId }, select: { timezone: true } }))?.timezone ?? 'UTC';
    const location = await prisma.workLocation.create({ data: { organizationId, ...parsed.data, timezone }, select: LOCATION_SELECT });
    await recordAuditEvent(req, { action: 'location.created', entityType: 'WorkLocation', entityId: location.id, metadata: { name: location.name } });
    return res.status(201).json({ location });
  } catch (error) {
    return fail(res, error, 'POST /api/app/company/locations', 'Failed to add the office');
  }
});

/**
 * @swagger
 * /api/app/company/locations/{id}:
 *   patch:
 *     summary: Rename an office or change its timezone (people admins)
 *     tags: [Company]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: "{ location }" }
 *       404: { description: Not found }
 *   delete:
 *     summary: Delete an office nobody is assigned to
 *     tags: [Company]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: Deleted }
 *       409: { description: People or holidays still use it }
 */
router.patch('/locations/:id', requireRole(...PEOPLE_ADMIN_ROLES), async (req, res) => {
  const params = idParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  const body = locationUpdateSchema.safeParse(req.body ?? {});
  if (!body.success) return badRequest(res, body.error);
  const { organizationId } = req.user!;
  try {
    if (!(await prisma.workLocation.findFirst({ where: { id: params.data.id, organizationId }, select: { id: true } }))) return res.status(404).json({ message: 'Office not found' });
    const location = await prisma.workLocation.update({ where: { id: params.data.id }, data: body.data, select: LOCATION_SELECT });
    await recordAuditEvent(req, { action: 'location.updated', entityType: 'WorkLocation', entityId: location.id, metadata: { fields: Object.keys(body.data) } });
    return res.json({ location });
  } catch (error) {
    return fail(res, error, 'PATCH /api/app/company/locations/:id', 'Failed to update the office');
  }
});

router.delete('/locations/:id', requireRole(...PEOPLE_ADMIN_ROLES), async (req, res) => {
  const params = idParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  const { organizationId } = req.user!;
  try {
    const row = await prisma.workLocation.findFirst({ where: { id: params.data.id, organizationId }, select: { name: true, _count: { select: { employees: true, holidays: true } } } });
    if (!row) return res.status(404).json({ message: 'Office not found' });
    if (row._count.employees || row._count.holidays) return res.status(409).json({ message: 'Move its people and holidays first.', code: 'LOCATION_IN_USE' });
    await prisma.workLocation.delete({ where: { id: params.data.id } });
    await recordAuditEvent(req, { action: 'location.deleted', entityType: 'WorkLocation', entityId: params.data.id, metadata: { name: row.name } });
    return res.json({ ok: true });
  } catch (error) {
    return fail(res, error, 'DELETE /api/app/company/locations/:id', 'Failed to delete the office');
  }
});

const holidaySchema = z
  .object({
    name: z.string().trim().min(2, 'Name the holiday').max(80),
    date: daySchema,
    locationId: z.string().uuid().nullish(),
    isOptional: z.boolean().default(false),
  })
  .strict();
const holidayQuery = z.object({ year: z.coerce.number().int().min(2000).max(2100).optional() }).strict();
const HOLIDAY_SELECT = { id: true, name: true, date: true, isOptional: true, location: { select: { id: true, name: true } } } as const;
const toHoliday = (h: { id: string; name: string; date: Date; isOptional: boolean; location: { id: string; name: string } | null }) => ({ ...h, date: h.date.toISOString().slice(0, 10) });

/**
 * @swagger
 * /api/app/company/holidays:
 *   get:
 *     summary: Company holidays for a calendar year (default this year) — leave doesn't count them
 *     tags: [Company]
 *     parameters:
 *       - { in: query, name: year, schema: { type: integer, example: 2027 } }
 *     responses:
 *       200: { description: "{ holidays: [{ id, name, date, isOptional, location }] }" }
 *   post:
 *     summary: Add a holiday (people admins). locationId = only that office; isOptional = people may pick it (it isn't off for everyone)
 *     tags: [Company]
 *     responses:
 *       201: { description: "{ holiday }" }
 *       409: { description: Already on that day }
 */
router.get('/holidays', async (req, res) => {
  const q = holidayQuery.safeParse(req.query);
  if (!q.success) return badRequest(res, q.error);
  const year = q.data.year ?? new Date().getUTCFullYear();
  try {
    const rows = await prisma.holiday.findMany({
      where: { organizationId: req.user!.organizationId, date: { gte: new Date(`${year}-01-01T00:00:00Z`), lte: new Date(`${year}-12-31T00:00:00Z`) } },
      orderBy: { date: 'asc' },
      select: HOLIDAY_SELECT,
    });
    return res.json({ holidays: rows.map(toHoliday) });
  } catch (error) {
    return fail(res, error, 'GET /api/app/company/holidays', 'Failed to load holidays');
  }
});

router.post('/holidays', requireRole(...PEOPLE_ADMIN_ROLES), async (req, res) => {
  const parsed = holidaySchema.safeParse(req.body ?? {});
  if (!parsed.success) return badRequest(res, parsed.error);
  const { organizationId } = req.user!;
  try {
    if (parsed.data.locationId && !(await prisma.workLocation.findFirst({ where: { id: parsed.data.locationId, organizationId }, select: { id: true } }))) {
      return res.status(400).json({ message: 'That office doesn’t exist.' });
    }
    const holiday = await prisma.holiday.create({
      data: { organizationId, name: parsed.data.name, date: new Date(`${parsed.data.date}T00:00:00Z`), locationId: parsed.data.locationId ?? null, isOptional: parsed.data.isOptional },
      select: HOLIDAY_SELECT,
    });
    await recordAuditEvent(req, { action: 'holiday.created', entityType: 'Holiday', entityId: holiday.id, metadata: { name: holiday.name, date: parsed.data.date } });
    return res.status(201).json({ holiday: toHoliday(holiday) });
  } catch (error) {
    if (/Holiday_organizationId_date_location_name_key/.test(error instanceof Error ? error.message : '')) {
      return res.status(409).json({ message: 'That holiday is already on the calendar.', code: 'NAME_TAKEN' });
    }
    return fail(res, error, 'POST /api/app/company/holidays', 'Failed to add the holiday');
  }
});

/**
 * @swagger
 * /api/app/company/holidays/{id}:
 *   delete:
 *     summary: Remove a holiday (people admins). Leave already applied keeps the days it counted.
 *     tags: [Company]
 *     responses:
 *       200: { description: Removed }
 *       404: { description: Not found }
 */
router.delete('/holidays/:id', requireRole(...PEOPLE_ADMIN_ROLES), async (req, res) => {
  const params = idParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  const { organizationId } = req.user!;
  try {
    const { count } = await prisma.holiday.deleteMany({ where: { id: params.data.id, organizationId } });
    if (!count) return res.status(404).json({ message: 'Holiday not found' });
    await recordAuditEvent(req, { action: 'holiday.deleted', entityType: 'Holiday', entityId: params.data.id });
    return res.json({ ok: true });
  } catch (error) {
    return fail(res, error, 'DELETE /api/app/company/holidays/:id', 'Failed to remove the holiday');
  }
});

export default router;
