import express from 'express';
import type { Response } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { calendarLimiter, conflictLimiter } from '../../middleware/rateLimiters';
import { availabilityFor, myCalendarStatus, myEvents, peopleIn, DEFAULT_WORKING_HOURS } from '../../services/calendar/CalendarService';
import { checkTime, toTimeCheckDto } from '../../services/ConflictService';
import { dayRangeInZone, daySchema, findSlots, zonedToUtc } from '../../services/SchedulingService';
import { entriesInvolving, toEvent } from '../../services/CalendarEntryService';
import { isValidTimeZone } from '../../services/OrganizationService';

// Calendar: your connection and working hours, colleagues' availability, and meeting slots
// (docs/06 "Scheduling logic", docs/09 "Calendar and scheduling"). Slots are computed by
// deterministic code (SchedulingService), never by the model. Mounted behind authenticateUser,
// so Pimon (internal key + acting user) gets exactly the same answers the person would.

const router = express.Router();

const MAX_RANGE_DAYS = 14;
// Your own calendar view: a month grid is 6 weeks.
const MAX_EVENT_RANGE_DAYS = 42;
const MAX_PEOPLE = 20;

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24-hour)');
const day = daySchema;
const uuid = z.string().uuid('Invalid user ID format');
const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

const workingHoursSchema = z
  .object({
    days: z.array(z.number().int().min(0).max(6)).min(1, 'Pick at least one working day').max(7),
    start: time,
    end: time,
    timeZone: z.string().max(64).refine(isValidTimeZone, 'Invalid timezone').optional(),
  })
  .refine((v) => toMinutes(v.end) - toMinutes(v.start) >= 60, { message: 'The working day must be at least an hour long', path: ['end'] });

const rangeFields = {
  from: day,
  to: day,
};
const checkRange = (v: { from: string; to: string }) => {
  const days = (Date.parse(`${v.to}T00:00:00Z`) - Date.parse(`${v.from}T00:00:00Z`)) / 86_400_000;
  return days >= 0 && days < MAX_RANGE_DAYS;
};
const rangeMessage = { message: `Pick a range of 1 to ${MAX_RANGE_DAYS} days, "from" before "to"`, path: ['to'] };

const eventsSchema = z
  .object(rangeFields)
  .strict()
  .refine(
    (v) => {
      const days = (Date.parse(`${v.to}T00:00:00Z`) - Date.parse(`${v.from}T00:00:00Z`)) / 86_400_000;
      return days >= 0 && days < MAX_EVENT_RANGE_DAYS;
    },
    { message: `Pick a range of 1 to ${MAX_EVENT_RANGE_DAYS} days, "from" before "to"`, path: ['to'] },
  );

const availabilitySchema = z.object({ userIds: z.array(uuid).min(1).max(MAX_PEOPLE), ...rangeFields }).refine(checkRange, rangeMessage);

const slotsSchema = z
  .object({
    // The organiser (the signed-in person) is always included as required.
    attendeeIds: z.array(uuid).max(MAX_PEOPLE - 1).default([]),
    optionalIds: z.array(uuid).max(MAX_PEOPLE).default([]),
    durationMin: z.number().int().min(15, 'At least 15 minutes').max(480, 'At most 8 hours'),
    ...rangeFields,
  })
  .refine(checkRange, rangeMessage);

const conflictsSchema = z
  .object({
    date: day,
    start: time,
    end: time,
    attendeeIds: z.array(uuid).max(50).default([]),
    excludeId: uuid.optional(),
  })
  .strict()
  .refine((v) => toMinutes(v.end) > toMinutes(v.start), { message: 'The end must be after the start', path: ['end'] });

const bad = (res: Response, error: z.ZodError) => res.status(400).json({ message: error.issues[0]?.message ?? 'Validation Error', errors: error.issues });

const fail = (res: Response, error: unknown, route: string) => {
  console.error(`Error in ${route}:`, error);
  return res.status(500).json({ message: 'Failed to read calendars' });
};

const iso = (d: Date) => d.toISOString();

/**
 * @swagger
 * /api/app/calendar/me:
 *   get:
 *     summary: Your calendar connection (connected / not_connected / reconnect), working hours and timezone
 *     tags: [Calendar]
 *     responses:
 *       200: { description: "{ calendar: { status, provider, email }, workingHours, timeZone }" }
 */
router.get('/me', async (req, res) => {
  const { id, organizationId } = req.user!;
  try {
    const [calendar, [person]] = await Promise.all([myCalendarStatus(id), peopleIn(organizationId, [id])]);
    return res.json({ calendar, workingHours: person?.workingHours ?? DEFAULT_WORKING_HOURS, timeZone: person?.timeZone ?? 'UTC' });
  } catch (error) {
    return fail(res, error, 'GET /api/app/calendar/me');
  }
});

/**
 * @swagger
 * /api/app/calendar/working-hours:
 *   put:
 *     summary: Set your working days and hours (and optionally your timezone). Pimon only proposes
 *       meeting times inside everyone's working hours.
 *     tags: [Calendar]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [days, start, end]
 *             properties:
 *               days: { type: array, items: { type: integer, minimum: 0, maximum: 6 }, description: "0 = Sunday" }
 *               start: { type: string, example: "09:30" }
 *               end: { type: string, example: "18:30" }
 *               timeZone: { type: string, example: Asia/Kolkata }
 *     responses:
 *       200: { description: "{ workingHours, timeZone }" }
 *       400: { description: Validation error }
 */
router.put('/working-hours', async (req, res) => {
  const parsed = workingHoursSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed.error);
  const { id, organizationId } = req.user!;
  const days = [...new Set(parsed.data.days)].sort();
  try {
    await prisma.$transaction([
      prisma.userPreference.upsert({
        where: { organizationId_userId: { organizationId, userId: id } },
        create: { organizationId, userId: id, workDays: days, workStart: parsed.data.start, workEnd: parsed.data.end },
        update: { workDays: days, workStart: parsed.data.start, workEnd: parsed.data.end },
      }),
      ...(parsed.data.timeZone ? [prisma.user.update({ where: { id }, data: { timezone: parsed.data.timeZone } })] : []),
    ]);
    const [person] = await peopleIn(organizationId, [id]);
    return res.json({ workingHours: person?.workingHours, timeZone: person?.timeZone });
  } catch (error) {
    return fail(res, error, 'PUT /api/app/calendar/working-hours');
  }
});

/**
 * @swagger
 * /api/app/calendar/events:
 *   get:
 *     summary: YOUR OWN events (title, time, place, join link) from your connected Google or
 *       Microsoft calendar, for whole days in your timezone. There is no way to read anyone
 *       else's events — colleagues only get busy times.
 *     tags: [Calendar]
 *     parameters:
 *       - { in: query, name: from, required: true, schema: { type: string, example: "2026-11-23" } }
 *       - { in: query, name: to, required: true, schema: { type: string, example: "2026-11-29" }, description: "Inclusive; at most 42 days after from" }
 *     responses:
 *       200:
 *         description: >
 *           { status: connected|not_connected|reconnect|unavailable, provider, timeZone, range,
 *           events: [{ id, title, allDay, start, end, location, joinUrl, webUrl, tentative }] }.
 *           Timed events use UTC ISO times; all-day events use YYYY-MM-DD with an exclusive end.
 *       400: { description: Validation error }
 *       429: { description: Rate limited }
 */
router.get('/events', calendarLimiter, async (req, res) => {
  const parsed = eventsSchema.safeParse(req.query);
  if (!parsed.success) return bad(res, parsed.error);
  const { id, organizationId } = req.user!;
  try {
    const [me] = await peopleIn(organizationId, [id]);
    const timeZone = me?.timeZone ?? 'UTC';
    const range = dayRangeInZone(parsed.data.from, parsed.data.to, timeZone);
    const [result, entries] = await Promise.all([myEvents(id, range.start, range.end), entriesInvolving(organizationId, [id], range.start, range.end)]);
    // Your Google/Outlook events plus what's on Skedula's own calendar (shown even with no
    // calendar connected).
    const source = result.provider ?? 'GOOGLE';
    return res.json({
      ...result,
      timeZone,
      range: { start: iso(range.start), end: iso(range.end) },
      events: [...result.events.map((e) => ({ ...e, source })), ...entries.map((e) => toEvent(e, id))],
    });
  } catch (error) {
    return fail(res, error, 'GET /api/app/calendar/events');
  }
});

/**
 * @swagger
 * /api/app/calendar/availability:
 *   post:
 *     summary: Busy times of colleagues in this workspace (times only, never event details), for
 *       whole days in YOUR timezone. People without a connected calendar come back with busy=null.
 *     tags: [Calendar]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [userIds, from, to]
 *             properties:
 *               userIds: { type: array, items: { type: string, format: uuid }, maxItems: 20 }
 *               from: { type: string, example: "2026-11-20" }
 *               to: { type: string, example: "2026-11-21" }
 *     responses:
 *       200: { description: "{ timeZone, range, people: [{ userId, name, timeZone, workingHours, status, busy }] }" }
 *       400: { description: Validation error, or someone not in this workspace }
 *       429: { description: Rate limited }
 */
router.post('/availability', calendarLimiter, async (req, res) => {
  const parsed = availabilitySchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed.error);
  const { id, organizationId } = req.user!;
  try {
    const wanted = [...new Set(parsed.data.userIds)];
    const [people, [me]] = await Promise.all([peopleIn(organizationId, wanted), peopleIn(organizationId, [id])]);
    if (people.length !== wanted.length) return res.status(400).json({ message: 'Everyone must be in this company.' });
    const timeZone = me?.timeZone ?? 'UTC';
    const range = dayRangeInZone(parsed.data.from, parsed.data.to, timeZone);
    const result = await availabilityFor(organizationId, people, range.start, range.end);
    return res.json({
      timeZone,
      range: { start: iso(range.start), end: iso(range.end) },
      people: result.map((p) => ({ ...p, busy: p.busy?.map((b) => ({ start: iso(b.start), end: iso(b.end) })) ?? null })),
    });
  } catch (error) {
    return fail(res, error, 'POST /api/app/calendar/availability');
  }
});

/**
 * @swagger
 * /api/app/calendar/slots:
 *   post:
 *     summary: The best meeting times for you and these colleagues — inside everyone's working
 *       hours, free on every known calendar, ranked — with a one-line reason each. Days are in
 *       YOUR timezone. People whose calendar isn't connected never block a slot; they're listed.
 *     tags: [Calendar]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [durationMin, from, to]
 *             properties:
 *               attendeeIds: { type: array, items: { type: string, format: uuid }, description: Required colleagues (you are added automatically) }
 *               optionalIds: { type: array, items: { type: string, format: uuid } }
 *               durationMin: { type: integer, minimum: 15, maximum: 480 }
 *               from: { type: string, example: "2026-11-20" }
 *               to: { type: string, example: "2026-11-20" }
 *     responses:
 *       200: { description: "{ timeZone, slots: [{ start, end, reason, backToBack }], unknown: [{ userId, name, status }], closest }" }
 *       400: { description: Validation error, or someone not in this workspace }
 *       429: { description: Rate limited }
 */
router.post('/slots', calendarLimiter, async (req, res) => {
  const parsed = slotsSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed.error);
  const { id, organizationId } = req.user!;
  const required = [...new Set([id, ...parsed.data.attendeeIds])];
  const optional = [...new Set(parsed.data.optionalIds)].filter((u) => !required.includes(u));
  try {
    const people = await peopleIn(organizationId, [...required, ...optional]);
    if (people.length !== required.length + optional.length) return res.status(400).json({ message: 'Everyone must be in this company.' });
    const organiser = people.find((p) => p.userId === id)!;
    const range = dayRangeInZone(parsed.data.from, parsed.data.to, organiser.timeZone);
    const availability = await availabilityFor(organizationId, people, range.start, range.end);

    const result = findSlots({
      attendees: availability.map((p) => ({
        userId: p.userId,
        name: p.name,
        timeZone: p.timeZone,
        workingHours: p.workingHours,
        busy: p.busy,
        calendarKnown: p.calendarKnown,
        required: required.includes(p.userId),
      })),
      organizerTimeZone: organiser.timeZone,
      durationMin: parsed.data.durationMin,
      rangeStart: range.start,
      rangeEnd: range.end,
      now: new Date(),
    });
    const statusBy = new Map(availability.map((p) => [p.userId, p.status]));
    return res.json({
      timeZone: organiser.timeZone,
      range: { start: iso(range.start), end: iso(range.end) },
      slots: result.slots.map((s) => ({ start: iso(s.start), end: iso(s.end), reason: s.reason, backToBack: s.backToBack })),
      unknown: result.unknown.map((u) => ({ ...u, status: statusBy.get(u.userId) ?? 'not_connected' })),
      closest: result.closest ? { start: iso(result.closest.start), end: iso(result.closest.end), busy: result.closest.busy } : null,
    });
  } catch (error) {
    return fail(res, error, 'POST /api/app/calendar/slots');
  }
});

/**
 * @swagger
 * /api/app/calendar/conflicts:
 *   post:
 *     summary: Who can't make this time — you and the people you'd invite — and free times near it.
 *       Times only, never what someone is busy with or which leave it is. The time is in YOUR timezone.
 *     tags: [Calendar]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [date, start, end]
 *             properties:
 *               date: { type: string, example: "2026-11-20" }
 *               start: { type: string, example: "11:00" }
 *               end: { type: string, example: "11:30" }
 *               attendeeIds: { type: array, items: { type: string, format: uuid }, maxItems: 50 }
 *               excludeId: { type: string, format: uuid, description: "The meeting being moved (it doesn't clash with itself)" }
 *     responses:
 *       200: { description: "{ timeZone, people: [{ userId, name, isYou, state: free|busy|away|outside_hours, busy: [{ start, end }], awayReason, calendarKnown }], suggestions: [{ start, end, reason }] }" }
 *       400: { description: Validation error, or someone not in this workspace }
 *       429: { description: Rate limited }
 */
router.post('/conflicts', conflictLimiter, async (req, res) => {
  const parsed = conflictsSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, parsed.error);
  const { id, organizationId } = req.user!;
  const { date, start, end, excludeId } = parsed.data;
  const attendeeIds = [...new Set(parsed.data.attendeeIds)].filter((u) => u !== id);
  try {
    const people = await peopleIn(organizationId, [id, ...attendeeIds]);
    if (people.length !== attendeeIds.length + 1) return res.status(400).json({ message: 'Everyone must be in this company.' });
    const zone = people.find((p) => p.userId === id)?.timeZone ?? 'UTC';
    const [y, m, d] = date.split('-').map(Number);
    const at = (hhmm: string) => zonedToUtc(y!, m!, d!, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3)), zone);
    return res.json(toTimeCheckDto(await checkTime(organizationId, id, { startAt: at(start), endAt: at(end), attendeeIds, excludeEntryId: excludeId })));
  } catch (error) {
    return fail(res, error, 'POST /api/app/calendar/conflicts');
  }
});

export default router;
