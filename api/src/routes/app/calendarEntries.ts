import express from 'express';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { calendarLimiter } from '../../middleware/rateLimiters';
import { createEntry, entryTimes, organizerName, toEvent, updateEntry, validateEntry, visibleEntry, type EntryInput } from '../../services/CalendarEntryService';
import { accessibleConversation, postSkedulaMessage, pushCards, pushMessageUpdate } from '../../services/ChatService';
import { checkEntry, conflictMessage, openConflicts, toPersonCheckDto, toTimeCheckDto } from '../../services/ConflictService';
import { detachCards, noticeCancelled, noticeInvited, noticeMoved, noticeRemoved, pushCalendarChanged } from '../../services/MeetingNotices';
import { recordAuditEvent } from '../../services/AuditEventService';
import { prisma } from '../../lib/prisma';
import { closeRoom, removeFromRoom, syncMeetingChat } from '../../services/MeetingService';
import { dropMeetingDocuments } from '../../services/MeetingDocumentService';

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
 * Someone busy or away that the organiser hasn't said yes to → 409 with who, when, and free times
 * near it (D45). True when the response was sent. `only`: check just these people (newly invited).
 */
async function stoppedByConflict(req: Request, res: Response, read: { input: EntryInput; timeZone: string }, opts: { excludeEntryId?: string; only?: string[] } = {}) {
  const check = await checkEntry(req.user!.organizationId, req.user!.id, read.input, read.timeZone, opts.excludeEntryId);
  if (!check) return false;
  const conflicts = openConflicts(check, read.input.acceptedConflicts).filter((p) => !opts.only || opts.only.includes(p.userId));
  if (!conflicts.length) return false;
  res.status(409).json({
    code: 'CONFLICT',
    message: conflictMessage(conflicts, check.timeZone),
    conflicts: conflicts.map(toPersonCheckDto),
    suggestions: toTimeCheckDto(check).suggestions,
    timeZone: check.timeZone,
  });
  return true;
}

/**
 * @swagger
 * /api/app/calendar/entries:
 *   post:
 *     summary: Add to your Skedula calendar — a MEETING with colleagues, or BUSY time just for you.
 *       Times are in your timezone. Invited colleagues see it on their calendar, and it counts as
 *       busy when anyone looks for a time. They're told in their bell. If someone is busy or away
 *       the meeting isn't saved (409) until you send their id in acceptedConflicts, or urgent.
 *       Not sent to Google/Outlook or by email yet.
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
 *               urgent: { type: boolean, default: false, description: "MEETING only: an emergency — booked over other plans, and always reaches everyone" }
 *               acceptedConflicts: { type: array, items: { type: string, format: uuid }, description: "People you saw are busy or away and invite anyway" }
 *               chatConversationId: { type: string, format: uuid, description: "Post the meeting in this chat (one you're in)" }
 *     responses:
 *       201: { description: "{ event } — as it appears on your calendar" }
 *       400: { description: Validation error, or someone not in this workspace }
 *       409: { description: "CONFLICT — { message, conflicts: [{ userId, name, state: busy|away, busy: [{ start, end }] }], suggestions: [{ start, end, reason }] }. Nothing was saved" }
 *       429: { description: Rate limited }
 */
router.post('/', calendarLimiter, async (req, res) => {
  try {
    const read = await readInput(req, res);
    if (!read) return;
    const { id, organizationId } = req.user!;
    const chat = read.input.chatConversationId ? await accessibleConversation(req.user!, read.input.chatConversationId) : null;
    if (read.input.chatConversationId && !chat) return res.status(404).json({ message: 'Conversation not found' });
    if (await stoppedByConflict(req, res, read)) return;
    const entry = await createEntry(organizationId, id, read.input, read.timeZone);
    await recordAuditEvent(req, { action: 'calendar_entry.created', entityType: 'CalendarEntry', entityId: entry.id, metadata: { kind: entry.kind, attendees: read.input.attendeeIds.length, urgent: entry.urgent, overConflicts: read.input.acceptedConflicts.length } });
    const by = organizerName(entry);
    pushCalendarChanged(organizationId, read.input.attendeeIds, { action: 'added', entryId: entry.id, title: entry.title, by });
    await noticeInvited(organizationId, by, entry, read.input.attendeeIds);
    if (chat && entry.kind === 'MEETING') await postSkedulaMessage(chat, { kind: 'CALL', authorId: id, body: entry.title, meetingId: entry.id });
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
 *       409: { description: "CONFLICT, as for POST — only when the time changes or people are added" }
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
    const added = read.input.attendeeIds.filter((u) => !before.includes(u));
    const times = entryTimes(read.input, read.timeZone);
    const moved = times.startAt.getTime() !== entry.startAt.getTime() || times.endAt.getTime() !== entry.endAt.getTime();
    // Same time, same people: nothing new to clash. Same time, more people: only they are checked.
    if ((moved || added.length) && (await stoppedByConflict(req, res, read, { excludeEntryId: entry.id, ...(moved ? {} : { only: added }) }))) return;
    const updated = await updateEntry(entry, read.input, read.timeZone, moved);
    await recordAuditEvent(req, { action: 'calendar_entry.updated', entityType: 'CalendarEntry', entityId: entry.id, metadata: { kind: updated.kind, attendees: read.input.attendeeIds.length } });
    const { organizationId } = req.user!;
    const by = organizerName(updated);
    const stayed = before.filter((u) => read.input.attendeeIds.includes(u));
    const dropped = before.filter((u) => !read.input.attendeeIds.includes(u));
    pushCalendarChanged(organizationId, [...new Set([...before, ...read.input.attendeeIds])], { action: 'changed', entryId: entry.id, title: updated.title, by });
    await noticeInvited(organizationId, by, updated, added);
    if (moved) await noticeMoved(organizationId, by, updated, stayed);
    await noticeRemoved(organizationId, by, updated, dropped);
    await pushCards(organizationId, { meetingId: entry.id });
    // The meeting's chat follows its people and title (D42).
    await syncMeetingChat(req.user!.organizationId, entry.id);
    // Taken off a live meeting → out of its room now; no longer a meeting → the room closes.
    if (entry.kind === 'MEETING' && entry.meetingStatus === 'LIVE') {
      if (updated.kind !== 'MEETING') await closeRoom(entry.id);
      else await removeFromRoom(entry.id, dropped);
    }
    // No longer a meeting → its documents go (D44).
    if (entry.kind === 'MEETING' && updated.kind !== 'MEETING') await dropMeetingDocuments(req.user!.organizationId, entry.id);
    return res.json({ event: toEvent(updated, req.user!.id) });
  } catch (error) {
    return fail(res, error, 'PUT /api/app/calendar/entries/:id');
  }
});

router.delete('/:id', calendarLimiter, async (req, res) => {
  try {
    const entry = await ownEntry(req, res);
    if (!entry) return;
    // The documents' files don't cascade with the rows: remove them first (D44).
    if (entry.kind === 'MEETING') await dropMeetingDocuments(req.user!.organizationId, entry.id);
    const { organizationId } = req.user!;
    const cards = await prisma.message.findMany({ where: { organizationId, meetingId: entry.id }, select: { id: true } });
    await prisma.$transaction([detachCards(organizationId, entry.id), prisma.calendarEntry.delete({ where: { id: entry.id } })]);
    // A meeting removed while its room is open: everyone is let out (D42).
    if (entry.kind === 'MEETING' && entry.meetingStatus === 'LIVE') await closeRoom(entry.id);
    await recordAuditEvent(req, { action: 'calendar_entry.deleted', entityType: 'CalendarEntry', entityId: entry.id, metadata: { kind: entry.kind } });
    const people = entry.attendees.map((a) => a.user.id);
    const by = organizerName(entry);
    pushCalendarChanged(organizationId, people, { action: 'removed', entryId: entry.id, title: entry.title, by });
    // Something already over isn't "cancelled".
    if (entry.endAt > new Date() && entry.meetingStatus !== 'ENDED') await noticeCancelled(organizationId, by, entry, people);
    for (const card of cards) await pushMessageUpdate(organizationId, card.id);
    return res.status(204).end();
  } catch (error) {
    return fail(res, error, 'DELETE /api/app/calendar/entries/:id');
  }
});

export default router;
