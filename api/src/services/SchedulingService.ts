import { z } from 'zod';
/**
 * Meeting-slot finder (docs/06_PIMON_AGENT_AND_TOOLS.md, "Scheduling logic").
 *
 * Pure and deterministic: no I/O, no clock. Every instant is a UTC `Date`; local wall-clock
 * time is derived per attendee with `Intl.DateTimeFormat`, so working hours are always checked
 * in that attendee's own timezone and stay correct across DST changes.
 */

export interface WorkingHours {
  /** Local weekdays, 0 = Sunday … 6 = Saturday. */
  days: number[];
  /** "HH:MM", 24 h, local. */
  start: string;
  /** "HH:MM", 24 h, local, later than `start` ("24:00" allowed). */
  end: string;
}

export interface BusyInterval {
  start: Date;
  end: Date;
}

export interface SlotAttendee {
  userId: string;
  name: string;
  /** IANA timezone. */
  timeZone: string;
  workingHours: WorkingHours;
  /** null = calendar unknown (not connected / external / fetch failed). */
  busy: BusyInterval[] | null;
  /**
   * false = their Google/Microsoft calendar couldn't be read, even though `busy` holds what
   * Skedula itself knows (entries added in Skedula). They are still reported as unknown.
   */
  calendarKnown?: boolean;
  required: boolean;
}

export interface FindSlotsInput {
  /** Includes the organiser. */
  attendees: SlotAttendee[];
  organizerTimeZone: string;
  /** 15..480 */
  durationMin: number;
  /** Inclusive. */
  rangeStart: Date;
  /** Exclusive. */
  rangeEnd: Date;
  now: Date;
  /** Default 15. */
  stepMin?: number;
  /** Default 3. */
  limit?: number;
}

export interface Slot {
  start: Date;
  end: Date;
  reason: string;
  /** Names of attendees with a meeting ending right before or starting right after. */
  backToBack: string[];
}

export interface ClosestOption {
  start: Date;
  end: Date;
  /** Names of required attendees busy then. */
  busy: string[];
}

export interface FindSlotsResult {
  slots: Slot[];
  /** Attendees whose busy is null (they never block a slot). */
  unknown: { userId: string; name: string }[];
  /** Only when `slots` is empty: the in-hours candidate with the fewest busy required attendees. */
  closest: ClosestOption | null;
}

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const BACK_TO_BACK_GAP_MS = 5 * MINUTE_MS;
const DAY_EDGE_MIN = 30;
const MIN_SPREAD_MS = 60 * MINUTE_MS;
/** Preferred organiser-local start times: 10:30 and 15:00, in minutes after midnight. */
const FOCUS_MINUTES = [10 * 60 + 30, 15 * 60];
const MIN_DURATION = 15;
const MAX_DURATION = 480;

// ---------------------------------------------------------------------------
// Timezone helpers
// ---------------------------------------------------------------------------

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const formatters = new Map<string, Intl.DateTimeFormat>();

/** One cached formatter per zone. `hourCycle: 'h23'` makes midnight "00", not "24". */
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    formatters.set(timeZone, fmt);
  }
  return fmt;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** Local wall-clock parts of an instant in a zone. */
export function localParts(
  instant: Date,
  timeZone: string,
): { year: number; month: number; day: number; weekday: number; hour: number; minute: number; dateKey: string } {
  const parts: Record<string, string> = {};
  for (const p of formatterFor(timeZone).formatToParts(instant)) parts[p.type] = p.value;
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  return {
    year,
    month,
    day,
    weekday: WEEKDAYS[parts.weekday],
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    dateKey: `${year}-${pad2(month)}-${pad2(day)}`,
  };
}

/** Zone offset (local − UTC) in ms at an instant, at minute precision. */
function offsetMs(instant: number, timeZone: string): number {
  const floored = Math.floor(instant / MINUTE_MS) * MINUTE_MS;
  const p = localParts(new Date(floored), timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - floored;
}

/**
 * UTC instant of a local wall-clock time in a zone. Guess with the offset at the naive UTC
 * reading, then re-check with the offset at the result: that second pass fixes the guess when a
 * DST change lies between the two. A wall time skipped by DST resolves to just after the gap.
 */
export function zonedToUtc(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
  const naive = Date.UTC(year, month - 1, day, hour, minute);
  const first = naive - offsetMs(naive, timeZone);
  const second = naive - offsetMs(first, timeZone);
  return new Date(second);
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar day in YYYY-MM-DD ("2026-02-31" and month 00 are not). */
export const isCalendarDay = (value: string) => {
  try {
    parseDate(value);
    return true;
  } catch {
    return false;
  }
};

/** The one zod schema for a "YYYY-MM-DD" day in a body or query. */
export const daySchema = z.string().refine(isCalendarDay, 'Use a real date as YYYY-MM-DD');

export function parseDate(value: string): [number, number, number] {
  const m = DATE_RE.exec(value);
  if (!m) throw new RangeError(`Invalid date "${value}", expected YYYY-MM-DD`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
    throw new RangeError(`Invalid date "${value}"`);
  }
  return [y, mo, d];
}

/**
 * Local calendar days [fromDate, toDate] (inclusive, "YYYY-MM-DD") in timeZone → UTC instants:
 * start = local 00:00 of fromDate, end = local 00:00 of the day after toDate. DST-correct.
 */
export function dayRangeInZone(fromDate: string, toDate: string, timeZone: string): { start: Date; end: Date } {
  const [fy, fm, fd] = parseDate(fromDate);
  const [ty, tm, td] = parseDate(toDate);
  // Calendar arithmetic on a UTC date is timezone-free; only midnight itself is zone-dependent.
  const next = new Date(Date.UTC(ty, tm - 1, td) + DAY_MS);
  const start = zonedToUtc(fy, fm, fd, 0, 0, timeZone);
  const end = zonedToUtc(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 0, 0, timeZone);
  if (end.getTime() <= start.getTime()) throw new RangeError('toDate must not be before fromDate');
  return { start, end };
}

// ---------------------------------------------------------------------------
// Slot finding
// ---------------------------------------------------------------------------

const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function parseHHMM(value: string): number {
  if (value === '24:00') return 24 * 60;
  const m = HHMM_RE.exec(value);
  if (!m) throw new RangeError(`Invalid time "${value}", expected HH:MM`);
  return Number(m[1]) * 60 + Number(m[2]);
}

interface Prepared {
  attendee: SlotAttendee;
  startMin: number;
  endMin: number;
  days: Set<number>;
  busy: { start: number; end: number }[] | null;
}

function prepare(attendee: SlotAttendee): Prepared {
  const startMin = parseHHMM(attendee.workingHours.start);
  const endMin = parseHHMM(attendee.workingHours.end);
  if (endMin <= startMin) throw new RangeError(`Working hours for ${attendee.name} must end after they start`);
  return {
    attendee,
    startMin,
    endMin,
    days: new Set(attendee.workingHours.days),
    busy:
      attendee.busy === null
        ? null
        : attendee.busy
            .map((b) => ({ start: b.start.getTime(), end: b.end.getTime() }))
            .filter((b) => b.end > b.start),
  };
}

/**
 * Where [start, end) sits in the attendee's local working day, or null if outside it.
 * Checks the first minute and the last minute (end − 1 min) so a slot may end exactly when the
 * working day ends. Both must be on the same local date, on a working day, inside the hours.
 */
function workingDayPosition(p: Prepared, start: number, end: number): { startMin: number; endMin: number } | null {
  const s = localParts(new Date(start), p.attendee.timeZone);
  const e = localParts(new Date(end - MINUTE_MS), p.attendee.timeZone);
  if (s.dateKey !== e.dateKey || !p.days.has(s.weekday)) return null;
  const startMin = s.hour * 60 + s.minute;
  const endMin = e.hour * 60 + e.minute + 1;
  if (startMin < p.startMin || endMin > p.endMin) return null;
  return { startMin, endMin };
}

function overlapsBusy(p: Prepared, start: number, end: number): boolean {
  return p.busy !== null && p.busy.some((b) => b.start < end && b.end > start);
}

/** Meeting ending within 5 min before `start` / starting within 5 min after `end`. */
function adjacency(p: Prepared, start: number, end: number): { before: boolean; after: boolean } {
  if (p.busy === null) return { before: false, after: false };
  return {
    before: p.busy.some((b) => b.end <= start && b.end >= start - BACK_TO_BACK_GAP_MS),
    after: p.busy.some((b) => b.start >= end && b.start <= end + BACK_TO_BACK_GAP_MS),
  };
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

interface Scored {
  start: number;
  end: number;
  backToBack: { name: string; before: boolean; after: boolean }[];
  optionalBusy: string[];
  atDayEdge: boolean;
  focusDistance: number;
}

function reasonFor(c: Scored, anyUnknown: boolean): string {
  const parts: string[] = [];
  if (c.optionalBusy.length > 0) {
    parts.push('Free for all required people');
    const verb = c.optionalBusy.length === 1 ? 'is' : 'are';
    parts.push(`${joinNames(c.optionalBusy)} (optional) ${verb} busy`);
  } else {
    parts.push(anyUnknown ? 'Everyone with a known calendar is free' : 'Everyone is free');
  }
  if (c.backToBack.length === 0) {
    parts.push('nobody has a meeting right before or after');
  } else {
    for (const b of c.backToBack) {
      const when = b.before && b.after ? 'right before and after' : b.before ? 'right before' : 'right after';
      parts.push(`${b.name} has a meeting ${when}`);
    }
  }
  return parts.join('; ');
}

/** Ranking (best first): back-to-back count, busy optionals, day edge, distance to focus time, earlier. */
function compareScored(a: Scored, b: Scored): number {
  return (
    a.backToBack.length - b.backToBack.length ||
    a.optionalBusy.length - b.optionalBusy.length ||
    Number(a.atDayEdge) - Number(b.atDayEdge) ||
    a.focusDistance - b.focusDistance ||
    a.start - b.start
  );
}

export function findSlots(input: FindSlotsInput): FindSlotsResult {
  const stepMin = input.stepMin ?? 15;
  const limit = input.limit ?? 3;
  if (!Number.isInteger(input.durationMin) || input.durationMin < MIN_DURATION || input.durationMin > MAX_DURATION) {
    throw new RangeError(`durationMin must be an integer between ${MIN_DURATION} and ${MAX_DURATION}`);
  }
  if (!Number.isInteger(stepMin) || stepMin <= 0) throw new RangeError('stepMin must be a positive integer');
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError('limit must be a positive integer');

  const prepared = input.attendees.map(prepare);
  const required = prepared.filter((p) => p.attendee.required);
  const optional = prepared.filter((p) => !p.attendee.required);
  const unknown = input.attendees.filter((a) => a.busy === null || a.calendarKnown === false).map((a) => ({ userId: a.userId, name: a.name }));

  const stepMs = stepMin * MINUTE_MS;
  const durationMs = input.durationMin * MINUTE_MS;
  const roundUp = (ms: number) => Math.ceil(ms / stepMs) * stepMs;
  const first = Math.max(roundUp(input.rangeStart.getTime()), roundUp(input.now.getTime()));
  const rangeEnd = input.rangeEnd.getTime();

  const valid: Scored[] = [];
  let closest: { start: number; end: number; busy: string[] } | null = null;

  for (let start = first; start + durationMs <= rangeEnd; start += stepMs) {
    const end = start + durationMs;

    // Inside every required attendee's working hours (each in their own zone)?
    const positions = required.map((p) => workingDayPosition(p, start, end));
    if (positions.some((pos) => pos === null)) continue;

    const busyRequired = required.filter((p) => overlapsBusy(p, start, end)).map((p) => p.attendee.name);
    if (busyRequired.length > 0) {
      if (closest === null || busyRequired.length < closest.busy.length) closest = { start, end, busy: busyRequired };
      continue;
    }

    const optionalBusy = optional.filter((p) => overlapsBusy(p, start, end)).map((p) => p.attendee.name);
    const backToBack: Scored['backToBack'] = [];
    for (const p of prepared) {
      if (overlapsBusy(p, start, end)) continue; // busy optionals are counted above, not as back-to-back
      const adj = adjacency(p, start, end);
      if (adj.before || adj.after) backToBack.push({ name: p.attendee.name, ...adj });
    }
    const atDayEdge = required.some((p, i) => {
      const pos = positions[i]!;
      return pos.startMin < p.startMin + DAY_EDGE_MIN || pos.endMin > p.endMin - DAY_EDGE_MIN;
    });
    const org = localParts(new Date(start), input.organizerTimeZone);
    const orgMin = org.hour * 60 + org.minute;
    const focusDistance = Math.min(...FOCUS_MINUTES.map((f) => Math.abs(orgMin - f)));

    valid.push({ start, end, backToBack, optionalBusy, atDayEdge, focusDistance });
  }

  // Pick greedily in rank order, keeping picks at least 60 minutes apart; then show by time.
  valid.sort(compareScored);
  const picked: Scored[] = [];
  for (const c of valid) {
    if (picked.length >= limit) break;
    if (picked.every((p) => Math.abs(p.start - c.start) >= MIN_SPREAD_MS)) picked.push(c);
  }
  picked.sort((a, b) => a.start - b.start);

  const slots: Slot[] = picked.map((c) => ({
    start: new Date(c.start),
    end: new Date(c.end),
    reason: reasonFor(c, unknown.length > 0),
    backToBack: c.backToBack.map((b) => b.name),
  }));

  return {
    slots,
    unknown,
    closest:
      slots.length === 0 && closest !== null
        ? { start: new Date(closest.start), end: new Date(closest.end), busy: closest.busy }
        : null,
  };
}
