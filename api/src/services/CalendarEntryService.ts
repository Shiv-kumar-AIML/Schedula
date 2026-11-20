import type { CalendarEntry, CalendarEntryKind, Prisma } from '@prisma/client';
import { z } from 'zod';
import { emitToUsers } from '../realtime/socket';
import { peopleIn } from './calendar/CalendarService';
import { prisma } from '../lib/prisma';
import type { BusyInterval, CalendarEvent } from './calendar/types';
import { dayRangeInZone, zonedToUtc } from './SchedulingService';

// Skedula's own calendar entries (D28): meetings added in Skedula, and busy time people block
// for themselves. Times are turned into instants here, in code, from the person's timezone.
// Everything is scoped to one workspace; callers check membership.

export interface EntryInput {
  kind: CalendarEntryKind;
  title: string;
  notes: string | null;
  location: string | null;
  allDay: boolean;
  /** YYYY-MM-DD, in the creator's timezone. */
  date: string;
  /** All-day: the last day (inclusive). Defaults to `date`. */
  endDate?: string;
  /** Timed: "HH:MM", same day. */
  start?: string;
  end?: string;
  attendeeIds: string[];
}

const withPeople = {
  createdBy: { select: { id: true, firstName: true, lastName: true } },
  attendees: { select: { user: { select: { id: true, firstName: true, lastName: true } } } },
} satisfies Prisma.CalendarEntryInclude;

type EntryWithPeople = Prisma.CalendarEntryGetPayload<{ include: typeof withPeople }>;

const nameOf = (u: { firstName: string | null; lastName: string | null }) => [u.firstName, u.lastName].filter(Boolean).join(' ') || 'Someone';

const nextDay = (date: string) => new Date(Date.parse(`${date}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** The instants (and floating days, for all-day) an entry covers, from what the person typed. */
export function entryTimes(input: Pick<EntryInput, 'allDay' | 'date' | 'endDate' | 'start' | 'end'>, timeZone: string) {
  if (input.allDay) {
    const last = input.endDate ?? input.date;
    const { start, end } = dayRangeInZone(input.date, last, timeZone);
    return { startAt: start, endAt: end, startDate: input.date, endDate: nextDay(last) };
  }
  const [y, m, d] = input.date.split('-').map(Number);
  const at = (hhmm: string) => zonedToUtc(y, m, d, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5)), timeZone);
  return { startAt: at(input.start!), endAt: at(input.end!), startDate: null, endDate: null };
}

/** Entries that involve any of these people (as creator or attendee) and overlap [from, to). */
export const entriesInvolving = (organizationId: string, userIds: string[], from: Date, to: Date) =>
  prisma.calendarEntry.findMany({
    where: {
      organizationId,
      startAt: { lt: to },
      endAt: { gt: from },
      OR: [{ createdById: { in: userIds } }, { attendees: { some: { userId: { in: userIds } } } }],
    },
    include: withPeople,
    orderBy: { startAt: 'asc' },
  });

/** One person's busy times from Skedula entries (times only — never titles). */
export const busyFromEntries = (entries: EntryWithPeople[], userId: string): BusyInterval[] =>
  entries
    .filter((e) => e.createdById === userId || e.attendees.some((a) => a.user.id === userId))
    .map((e) => ({ start: e.startAt, end: e.endAt }));

/** An entry as it appears on the calendar of `viewerId` (who created it or is invited). */
export const toEvent = (e: EntryWithPeople, viewerId: string): CalendarEvent & { source: 'SKEDULA'; skedula: SkedulaDetails } => ({
  id: `skedula:${e.id}`,
  title: e.title,
  allDay: e.allDay,
  start: e.allDay && e.startDate ? e.startDate : e.startAt.toISOString(),
  end: e.allDay && e.endDate ? e.endDate : e.endAt.toISOString(),
  location: e.location,
  joinUrl: null,
  webUrl: null,
  tentative: false,
  source: 'SKEDULA',
  skedula: {
    id: e.id,
    kind: e.kind,
    notes: e.notes,
    canEdit: e.createdById === viewerId,
    organizer: { userId: e.createdBy.id, name: nameOf(e.createdBy) },
    attendees: e.attendees.map((a) => ({ userId: a.user.id, name: nameOf(a.user) })),
  },
});

export interface SkedulaDetails {
  id: string;
  kind: CalendarEntryKind;
  notes: string | null;
  canEdit: boolean;
  organizer: { userId: string; name: string };
  attendees: { userId: string; name: string }[];
}

export const createEntry = (organizationId: string, createdById: string, input: EntryInput, timeZone: string) =>
  prisma.calendarEntry.create({
    data: {
      organizationId,
      createdById,
      kind: input.kind,
      title: input.title,
      notes: input.notes,
      location: input.location,
      allDay: input.allDay,
      ...entryTimes(input, timeZone),
      attendees: { create: input.attendeeIds.map((userId) => ({ organizationId, userId })) },
    },
    include: withPeople,
  });

/** Replaces an entry's fields and its attendee list in one transaction. */
export const updateEntry = async (entry: CalendarEntry, input: EntryInput, timeZone: string) => {
  const [, updated] = await prisma.$transaction([
    prisma.calendarEntryAttendee.deleteMany({ where: { entryId: entry.id, userId: { notIn: input.attendeeIds } } }),
    prisma.calendarEntry.update({
      where: { id: entry.id },
      data: {
        kind: input.kind,
        title: input.title,
        notes: input.notes,
        location: input.location,
        allDay: input.allDay,
        ...entryTimes(input, timeZone),
        attendees: {
          connectOrCreate: input.attendeeIds.map((userId) => ({
            where: { entryId_userId: { entryId: entry.id, userId } },
            create: { organizationId: entry.organizationId, userId },
          })),
        },
      },
      include: withPeople,
    }),
  ]);
  return updated;
};

/** The entry, if this person may see it: they created it or are invited. Anything else → null (404). */
export const visibleEntry = (organizationId: string, userId: string, id: string) =>
  prisma.calendarEntry.findFirst({
    where: { id, organizationId, OR: [{ createdById: userId }, { attendees: { some: { userId } } }] },
    include: withPeople,
  });

// ── Validation (shared by the manual route and approved Pimon proposals) ──────────────────

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24-hour)');
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);
const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
const daysBetween = (a: string, b: string) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000;

const MAX_ATTENDEES = 50;
const MAX_ALL_DAY_DAYS = 31;

export const entrySchema = z
  .object({
    kind: z.enum(['MEETING', 'BUSY']),
    title: z.string().trim().min(1, 'Give it a title').max(200, 'Keep the title under 200 characters'),
    notes: optionalText(2000),
    location: optionalText(200),
    allDay: z.boolean().default(false),
    date: day,
    endDate: day.optional(),
    start: time.optional(),
    end: time.optional(),
    attendeeIds: z.array(z.string().uuid('Invalid user ID format')).max(MAX_ATTENDEES).default([]),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.allDay) {
      const span = v.endDate ? daysBetween(v.date, v.endDate) : 0;
      if (span < 0) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'The last day must be on or after the first' });
      if (span >= MAX_ALL_DAY_DAYS) ctx.addIssue({ code: 'custom', path: ['endDate'], message: `At most ${MAX_ALL_DAY_DAYS} days` });
    } else {
      if (!v.start) ctx.addIssue({ code: 'custom', path: ['start'], message: 'Pick a start time' });
      if (!v.end) ctx.addIssue({ code: 'custom', path: ['end'], message: 'Pick an end time' });
      if (v.start && v.end && toMinutes(v.end) <= toMinutes(v.start)) ctx.addIssue({ code: 'custom', path: ['end'], message: 'The end must be after the start' });
    }
    if (v.kind === 'BUSY' && v.attendeeIds.length) ctx.addIssue({ code: 'custom', path: ['attendeeIds'], message: 'Busy time is just for you — make it a meeting to invite people' });
  });


export type EntryCheck =
  | { ok: true; input: EntryInput; timeZone: string; names: Map<string, string> }
  | { ok: false; message: string; errors?: z.ZodIssue[] };

/** Validates a body and checks every attendee is an active member of the workspace. */
export async function validateEntry(organizationId: string, userId: string, body: unknown): Promise<EntryCheck> {
  const parsed = entrySchema.safeParse(body);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? 'Validation Error', errors: parsed.error.issues };
  const attendeeIds = [...new Set(parsed.data.attendeeIds)].filter((u) => u !== userId);
  const people = await peopleIn(organizationId, [userId, ...attendeeIds]);
  if (people.length !== attendeeIds.length + 1) return { ok: false, message: 'Everyone invited must be an active member of this workspace.' };
  const timeZone = people.find((p) => p.userId === userId)?.timeZone ?? 'UTC';
  return { ok: true, input: { ...parsed.data, attendeeIds }, timeZone, names: new Map(people.map((p) => [p.userId, p.name])) };
}

/** Tells invited people (live) that an entry they're on was added, changed or removed. */
export const notifyEntry = (
  who: { id: string; organizationId: string },
  by: string,
  userIds: string[],
  payload: { action: 'added' | 'changed' | 'removed'; entryId: string; title: string },
) => emitToUsers(who.organizationId, userIds.filter((u) => u !== who.id), 'calendar:changed', { ...payload, by });

export const organizerName = (e: { createdBy: { firstName: string | null; lastName: string | null } }) =>
  [e.createdBy.firstName, e.createdBy.lastName].filter(Boolean).join(' ') || 'Someone';
