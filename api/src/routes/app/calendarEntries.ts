import express from 'express';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { calendarLimiter } from '../../middleware/rateLimiters';
import { createEntry, notifyEntry, organizerName, toEvent, updateEntry, validateEntry, visibleEntry, type EntryInput } from '../../services/CalendarEntryService';
import { recordAuditEvent } from '../../services/AuditEventService';
import { prisma } from '../../lib/prisma';

// Adding to Skedula's own calendar (D28): a meeting with colleagues, or busy time you block for
// yourself. Only the person who added an entry can change or remove it. Mounted behind
// authenticateUser at /calendar/entries.

const router = express.Router();

const idParam = z.string().uuid();

const fail = (res: Response, error: unknown, route: string) => {
  console.error(`Error in ${route}:`, error);
  return res.status(500).json({ message: 'Failed to save the calendar entry' });
};

/** Validates the body (same rules as an approved Pimon proposal); sends the 400 itself. */
async function readInput(req: Request, res: Response): Promise<{ input: EntryInput; timeZone: string } | null> {
  const checked = await validateEntry(req.user!.organizationId, req.user!.id, req.body);
  if (!checked.ok) {
    res.status(400).json({ message: checked.message, errors: checked.errors });
    return null;
  }
  return checked;
}

/**
 * @swagger
 * /api/app/calendar/entries:
 *   post:
 *     summary: Add to your Skedula calendar — a MEETING with colleagues, or BUSY time just for you.
 *       Times are in your timezone. Invited colleagues see it on their calendar, and it counts as
 *       busy when anyone looks for a time. Not sent to Google/Outlook or by email yet.
 *     tags: [Calendar]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [kind, title, date]
 *             properties:
 *               kind: { type: string, enum: [MEETING, BUSY] }
 *               title: { type: string, maxLength: 200 }
 *               notes: { type: string, maxLength: 2000 }
 *               location: { type: string, maxLength: 200 }
 *               allDay: { type: boolean, default: false }
 *               date: { type: string, example: "2026-11-23" }
 *               endDate: { type: string, example: "2026-11-24", description: "All-day only: the last day (inclusive), at most 31 days" }
 *               start: { type: string, example: "11:00", description: "Timed only" }
 *               end: { type: string, example: "11:45", description: "Timed only; after start, same day" }
 *               attendeeIds: { type: array, items: { type: string, format: uuid }, maxItems: 50, description: "MEETING only; workspace members" }
 *     responses:
 *       201: { description: "{ event } — as it appears on your calendar" }
 *       400: { description: Validation error, or someone not in this workspace }
 *       429: { description: Rate limited }
 */
router.post('/', calendarLimiter, async (req, res) => {
  try {
    const read = await readInput(req, res);
    if (!read) return;
    const { id, organizationId } = req.user!;
    const entry = await createEntry(organizationId, id, read.input, read.timeZone);
    await recordAuditEvent(req, { action: 'calendar_entry.created', entityType: 'CalendarEntry', entityId: entry.id, metadata: { kind: entry.kind, attendees: read.input.attendeeIds.length } });
    notifyEntry(req.user!, organizerName(entry), read.input.attendeeIds, { action: 'added', entryId: entry.id, title: entry.title });
    return res.status(201).json({ event: toEvent(entry, id) });
  } catch (error) {
    return fail(res, error, 'POST /api/app/calendar/entries');
  }
});

/** The entry if the caller added it. Not visible → 404; visible but someone else's → 403. */
async function ownEntry(req: Request, res: Response) {
  const parsedId = idParam.safeParse(req.params.id);
  if (!parsedId.success) {
    res.status(400).json({ message: 'Invalid entry ID format' });
    return null;
  }
  const { id, organizationId } = req.user!;
  const entry = await visibleEntry(organizationId, id, parsedId.data);
  if (!entry) {
    res.status(404).json({ message: 'Calendar entry not found' });
    return null;
  }
  if (entry.createdById !== id) {
    res.status(403).json({ message: 'Only the person who added it can change it' });
    return null;
  }
  return entry;
}

/**
 * @swagger
 * /api/app/calendar/entries/{id}:
 *   put:
 *     summary: Change an entry you added (same body as POST; replaces it, attendees included)
 *     tags: [Calendar]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: "{ event }" }
 *       400: { description: Validation error }
 *       403: { description: You're invited but didn't add it }
 *       404: { description: Not found (or not yours to see) }
 *   delete:
 *     summary: Remove an entry you added (it disappears for everyone invited)
 *     tags: [Calendar]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       204: { description: Removed }
 *       403: { description: You're invited but didn't add it }
 *       404: { description: Not found (or not yours to see) }
 */
router.put('/:id', calendarLimiter, async (req, res) => {
  try {
    const entry = await ownEntry(req, res);
    if (!entry) return;
    const read = await readInput(req, res);
    if (!read) return;
    const before = entry.attendees.map((a) => a.user.id);
    const updated = await updateEntry(entry, read.input, read.timeZone);
    await recordAuditEvent(req, { action: 'calendar_entry.updated', entityType: 'CalendarEntry', entityId: entry.id, metadata: { kind: updated.kind, attendees: read.input.attendeeIds.length } });
    notifyEntry(req.user!, organizerName(updated), [...new Set([...before, ...read.input.attendeeIds])], { action: 'changed', entryId: entry.id, title: updated.title });
    return res.json({ event: toEvent(updated, req.user!.id) });
  } catch (error) {
    return fail(res, error, 'PUT /api/app/calendar/entries/:id');
  }
});

router.delete('/:id', calendarLimiter, async (req, res) => {
  try {
    const entry = await ownEntry(req, res);
    if (!entry) return;
    await prisma.calendarEntry.delete({ where: { id: entry.id } });
    await recordAuditEvent(req, { action: 'calendar_entry.deleted', entityType: 'CalendarEntry', entityId: entry.id, metadata: { kind: entry.kind } });
    notifyEntry(
      req.user!,
      organizerName(entry),
      entry.attendees.map((a) => a.user.id),
      { action: 'removed', entryId: entry.id, title: entry.title },
    );
    return res.status(204).end();
  } catch (error) {
    return fail(res, error, 'DELETE /api/app/calendar/entries/:id');
  }
});

export default router;
