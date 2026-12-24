import { availabilityFor, peopleIn, type PersonAvailability } from './calendar/CalendarService';
import type { BusyInterval } from './calendar/types';
import { entryTimes, type EntryInput } from './CalendarEntryService';
import { findSlots, localParts } from './SchedulingService';

// Who can't make a time (D45, docs/06 "Conflicts"). One check used everywhere a meeting is made:
// the event dialog's live panel, POST/PUT /calendar/entries (409 until the organiser has seen
// every conflict), Pimon's proposals, and calls. It returns times only — never what someone is
// busy with, nor the kind of leave.

export type PersonState = 'free' | 'busy' | 'away' | 'outside_hours';

export interface PersonCheck {
  userId: string;
  name: string;
  isYou: boolean;
  state: PersonState;
  /** busy: the clashing times. away: why, in one word. */
  busy: BusyInterval[];
  awayReason: 'leave' | 'holiday' | null;
  timeZone: string;
  /** False = their Google/Outlook calendar isn't connected or couldn't be read: only what
   *  Skedula knows was checked. */
  calendarKnown: boolean;
}

export interface TimeCheck {
  timeZone: string;
  people: PersonCheck[];
  suggestions: { start: Date; end: Date; reason: string }[];
}

const DAY_MS = 86_400_000;
const SUGGESTIONS = 3;
const SUGGEST_DAYS = 6;

const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

const outsideHours = (p: Pick<PersonAvailability, 'timeZone' | 'workingHours'>, start: Date, end: Date) => {
  const a = localParts(start, p.timeZone);
  const b = localParts(new Date(end.getTime() - 60_000), p.timeZone);
  return (
    a.dateKey !== b.dateKey ||
    !p.workingHours.days.includes(a.weekday) ||
    a.hour * 60 + a.minute < toMinutes(p.workingHours.start) ||
    b.hour * 60 + b.minute + 1 > toMinutes(p.workingHours.end)
  );
};

const overlapping = <T extends BusyInterval>(list: T[], start: Date, end: Date) => list.filter((b) => b.start < end && b.end > start);

/** How each person stands at [start, end): away and busy are conflicts; outside hours is a heads-up. */
export const stateAt = (p: PersonAvailability, organiserId: string, start: Date, end: Date): PersonCheck => {
  const away = overlapping(p.away, start, end);
  const busy = overlapping(p.busy ?? [], start, end);
  const state: PersonState = away.length ? 'away' : busy.length ? 'busy' : outsideHours(p, start, end) ? 'outside_hours' : 'free';
  return {
    userId: p.userId,
    name: p.name,
    isYou: p.userId === organiserId,
    state,
    busy: state === 'busy' ? mergeIntervals(busy) : [],
    awayReason: away[0]?.reason ?? null,
    timeZone: p.timeZone,
    calendarKnown: p.calendarKnown,
  };
};

/** Overlapping or touching times joined, so the same meeting on two calendars reads as one. */
export const mergeIntervals = (list: BusyInterval[]): BusyInterval[] => {
  const out: BusyInterval[] = [];
  for (const b of [...list].sort((x, y) => x.start.getTime() - y.start.getTime())) {
    const last = out.at(-1);
    if (last && b.start <= last.end) last.end = b.end > last.end ? b.end : last.end;
    else out.push({ start: b.start, end: b.end });
  }
  return out;
};

export interface TimeQuery {
  startAt: Date;
  endAt: Date;
  attendeeIds: string[];
  /** The meeting being moved: it doesn't clash with itself. */
  excludeEntryId?: string;
  /** Look for free times too when someone can't make it (default true). */
  suggest?: boolean;
}

/** Everyone in the meeting (the organiser included) at that time, plus free times near it. */
export const checkTime = async (organizationId: string, organiserId: string, q: TimeQuery, now = new Date()): Promise<TimeCheck> => {
  const people = await peopleIn(organizationId, [...new Set([organiserId, ...q.attendeeIds])]);
  const organiser = people.find((p) => p.userId === organiserId);
  const timeZone = organiser?.timeZone ?? 'UTC';
  const suggest = q.suggest !== false;
  // One read covers the asked time and the days we suggest from.
  const to = suggest ? new Date(Math.max(q.endAt.getTime(), q.startAt.getTime() + SUGGEST_DAYS * DAY_MS)) : q.endAt;
  const from = suggest ? new Date(q.startAt.getTime() - DAY_MS) : q.startAt;
  const availability = await availabilityFor(organizationId, people, from, to, { excludeEntryId: q.excludeEntryId });
  const checks = availability.map((p) => stateAt(p, organiserId, q.startAt, q.endAt)).sort((a, b) => Number(b.isYou) - Number(a.isYou));
  const clash = checks.some(isConflict);
  return { timeZone, people: checks, suggestions: suggest && clash ? suggestTimes(availability, timeZone, q, now) : [] };
};

/** Free times for everyone: the same day first, then the days after. */
const suggestTimes = (availability: PersonAvailability[], timeZone: string, q: TimeQuery, now: Date) => {
  const durationMin = Math.round((q.endAt.getTime() - q.startAt.getTime()) / 60_000);
  if (durationMin < 15 || durationMin > 480) return [];
  const day = localParts(q.startAt, timeZone);
  const dayStart = new Date(q.startAt.getTime() - (day.hour * 60 + day.minute) * 60_000);
  const search = (rangeStart: Date, rangeEnd: Date, limit: number) =>
    findSlots({
      attendees: availability.map((p) => ({ ...p, required: true })),
      organizerTimeZone: timeZone,
      durationMin,
      rangeStart,
      rangeEnd,
      now,
      limit,
    }).slots.map(({ start, end, reason }) => ({ start, end, reason }));
  const sameDay = search(dayStart, new Date(dayStart.getTime() + DAY_MS), SUGGESTIONS);
  if (sameDay.length >= SUGGESTIONS) return sameDay;
  const later = search(new Date(dayStart.getTime() + DAY_MS), new Date(dayStart.getTime() + (SUGGEST_DAYS - 1) * DAY_MS), SUGGESTIONS - sameDay.length);
  return [...sameDay, ...later];
};

export const isConflict = (p: PersonCheck) => p.state === 'busy' || p.state === 'away';

/** Conflicts the organiser hasn't said yes to. */
export const openConflicts = (check: TimeCheck, accepted: string[]) => check.people.filter((p) => isConflict(p) && !accepted.includes(p.userId));

/**
 * The check for a calendar entry about to be saved, or null when none applies: busy time and
 * all-day entries don't invite anyone to a time, and an urgent meeting is booked over other plans.
 */
export const checkEntry = async (organizationId: string, organiserId: string, input: EntryInput, timeZone: string, excludeEntryId?: string, now = new Date()) => {
  if (input.kind !== 'MEETING' || input.allDay || input.urgent) return null;
  const { startAt, endAt } = entryTimes(input, timeZone);
  if (endAt <= now) return null;
  return checkTime(organizationId, organiserId, { startAt, endAt, attendeeIds: input.attendeeIds, excludeEntryId }, now);
};

// ─── In words ───────────────────────────────────────────────────────────────

const clockIn = (d: Date, timeZone: string) => new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone }).format(d);

/** "Raj is busy 11:30 AM – 12:00 PM" / "Raj is on leave" / "You’re away (holiday)". */
export const describeConflict = (p: PersonCheck, timeZone: string) => {
  const who = p.isYou ? 'You’re' : `${p.name} is`;
  if (p.state === 'away') return p.awayReason === 'holiday' ? `${who} away (company holiday)` : `${who} on leave`;
  return `${who} busy ${p.busy.map((b) => `${clockIn(b.start, timeZone)} – ${clockIn(b.end, timeZone)}`).join(', ')}`;
};

export const conflictMessage = (conflicts: PersonCheck[], timeZone: string) => {
  const shown = conflicts.slice(0, 3).map((p) => describeConflict(p, timeZone));
  const more = conflicts.length - shown.length;
  return `${shown.join('. ')}${more > 0 ? `, and ${more} more can’t make it` : ''}.`;
};

const iso = (d: Date) => d.toISOString();

export const toPersonCheckDto = (p: PersonCheck) => ({ ...p, busy: p.busy.map((b) => ({ start: iso(b.start), end: iso(b.end) })) });

export const toTimeCheckDto = (c: TimeCheck) => ({
  timeZone: c.timeZone,
  people: c.people.map(toPersonCheckDto),
  suggestions: c.suggestions.map((s) => ({ start: iso(s.start), end: iso(s.end), reason: s.reason })),
});
