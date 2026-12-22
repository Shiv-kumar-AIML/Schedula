import { Prisma, type LeaveAccrual, type LeavePeriod, type LeaveType, type OrganizationRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { emitToUsers } from '../realtime/socket';
import { isPeopleAdmin, PEOPLE_ADMIN_ROLES } from './EmployeeService';
import { notify } from './NotificationService';
import { daySchema } from './SchedulingService';

// Leave (docs/18_LEAVE.md, D40). Every company sets its own rules per leave type: how much, how
// it's credited (yearly, monthly, quarterly, half-yearly or by hand), probation, the sandwich
// rule, "at most N a month", notice, half days, approval. All of it is decided here, in code —
// never in a prompt. Balances are the append-only ledger (docs/15 §4): credits are written lazily
// and idempotently (`ensureLedger`), so reading a balance twice, or on two API instances, is safe.

export class LeaveError extends Error {
  constructor(
    public status: 400 | 403 | 404 | 409,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

export interface LeaveActor {
  id: string;
  organizationId: string;
  role: OrganizationRole;
}

// ─── Schemas (shared with Pimon's approval action) ─────────────────────────

const halfStep = (max: number) =>
  z
    .number()
    .min(0)
    .max(max)
    .refine((v) => Number.isInteger(v * 2), 'Use whole or half days');

export const leaveTypeSchema = z
  .object({
    name: z.string().trim().min(2, 'Give the leave a name').max(60),
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{1,6}$/, 'A short code of up to 6 letters, like CL'),
    description: z.string().trim().max(500).nullish(),
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .nullish(),
    isPaid: z.boolean().default(true),
    unlimited: z.boolean().default(false),
    annualAllowance: halfStep(366).default(0),
    accrual: z.enum(['YEARLY_UPFRONT', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'MANUAL']).default('YEARLY_UPFRONT'),
    prorate: z.boolean().default(true),
    carryForwardMax: halfStep(366).default(0),
    allowedDuringProbation: z.boolean().default(true),
    minTenureDays: z.number().int().min(0).max(3650).default(0),
    employmentTypes: z.array(z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN', 'CONSULTANT'])).max(5).default([]),
    noticeDays: z.number().int().min(0).max(90).default(0),
    allowHalfDay: z.boolean().default(true),
    maxConsecutiveDays: z.number().int().min(1).max(366).nullish(),
    limitDays: halfStep(366).nullish(),
    limitPeriod: z.enum(['MONTH', 'QUARTER', 'HALF_YEAR', 'YEAR']).nullish(),
    allowNegative: z.boolean().default(false),
    sandwich: z.boolean().default(false),
    requiresApproval: z.boolean().default(true),
  })
  .strict()
  .refine((v) => (v.limitDays == null) === (v.limitPeriod == null), { message: 'Give both the number of days and the period for a limit', path: ['limitDays'] })
  .refine((v) => v.limitDays == null || v.limitDays > 0, { message: 'A limit must be more than 0 days', path: ['limitDays'] })
  .refine((v) => v.unlimited || v.accrual === 'MANUAL' || v.annualAllowance > 0, { message: 'How many days a year?', path: ['annualAllowance'] });

export type LeaveTypeInput = z.infer<typeof leaveTypeSchema>;

export const applySchema = z
  .object({
    leaveTypeId: z.string().uuid('Pick a leave type'),
    startDate: daySchema,
    endDate: daySchema,
    // Multi-day: starts after lunch / ends at lunch. One day: either one = a half day.
    startHalf: z.boolean().default(false),
    endHalf: z.boolean().default(false),
    reason: z.string().trim().max(1000).nullish(),
  })
  .strict()
  .refine((v) => v.endDate >= v.startDate, { message: 'The leave can’t end before it starts', path: ['endDate'] });

export type ApplyInput = z.infer<typeof applySchema>;

export const adjustSchema = z
  .object({
    employeeId: z.string().uuid(),
    leaveTypeId: z.string().uuid(),
    days: z
      .number()
      .min(-366)
      .max(366)
      .refine((v) => v !== 0 && Number.isInteger(v * 2), 'A non-zero number of whole or half days'),
    note: z.string().trim().min(3, 'Say why, so the balance can be explained').max(300),
  })
  .strict();

// ─── Dates (all YYYY-MM-DD, UTC midnight) ──────────────────────────────────

const pad = (n: number) => String(n).padStart(2, '0');
const toDate = (day: string) => new Date(`${day}T00:00:00Z`);
export const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => dayOf(new Date(toDate(day).getTime() + n * 86_400_000));
const monthStart = (year: number, monthIndex: number) => `${year + Math.floor(monthIndex / 12)}-${pad((((monthIndex % 12) + 12) % 12) + 1)}-01`;
const weekday = (day: string) => toDate(day).getUTCDay();
const round2 = (n: number) => Math.round(n * 100) / 100;
const roundHalf = (n: number) => Math.round(n * 2) / 2;
const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d));

/** Today in the company's timezone. */
export const todayIn = (timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

/** The leave year a day belongs to: the calendar year that leave year starts in. */
export const leaveYearOf = (day: string, startMonth: number) => {
  const y = Number(day.slice(0, 4));
  const m = Number(day.slice(5, 7));
  return m >= startMonth ? y : y - 1;
};

const PERIOD_MONTHS: Record<Exclude<LeaveAccrual, 'MANUAL'>, number> = { YEARLY_UPFRONT: 12, MONTHLY: 1, QUARTERLY: 3, HALF_YEARLY: 6 };
const LIMIT_MONTHS: Record<LeavePeriod, number> = { MONTH: 1, QUARTER: 3, HALF_YEAR: 6, YEAR: 12 };

/** The periods of leave year `year` that are `len` months long: [start, end] days. */
export const periodsOf = (year: number, startMonth: number, len: number) =>
  Array.from({ length: 12 / len }, (_, p) => {
    const first = startMonth - 1 + p * len;
    return { index: p, start: monthStart(year, first), end: addDays(monthStart(year, first + len), -1) };
  });

/** The period (of `len` months, aligned to the leave year) holding `day`. Months align to calendar months. */
const periodHolding = (day: string, startMonth: number, len: number) => {
  const year = leaveYearOf(day, startMonth);
  return periodsOf(year, startMonth, len).find((p) => p.start <= day && day <= p.end)!;
};

// ─── Credits ───────────────────────────────────────────────────────────────

type TypeRules = Pick<LeaveType, 'id' | 'accrual' | 'annualAllowance' | 'prorate' | 'carryForwardMax' | 'unlimited'>;
type Person = { id: string; joiningDate: Date; exitDate?: Date | null };

/**
 * The credit for one period. Someone who joins during the period gets (when `prorate`) a share
 * for the months left, counting the joining month only when they joined by the 15th; rounded to
 * half days. Someone who hasn't joined yet, or has left, gets nothing.
 */
export const creditFor = (type: TypeRules, period: { index: number; start: string; end: string }, len: number, joined: string, exited: string | null) => {
  const base = num(type.annualAllowance) / (12 / len);
  if (joined > period.end || (exited && exited < period.start)) return 0;
  // Full periods follow the running total, so 15 a year by quarter is 4 + 3.5 + 4 + 3.5 = 15.
  if (joined <= period.start || !type.prorate) return roundHalf(base * (period.index + 1)) - roundHalf(base * period.index);
  const jy = Number(joined.slice(0, 4));
  const jm = Number(joined.slice(5, 7));
  const py = Number(period.start.slice(0, 4));
  const pm = Number(period.start.slice(5, 7));
  const monthsIn = (jy - py) * 12 + (jm - pm); // months of the period before the joining month
  const left = len - monthsIn - (Number(joined.slice(8, 10)) > 15 ? 1 : 0);
  return roundHalf((base * Math.max(left, 0)) / len);
};

const scheduleFor = (type: TypeRules, year: number, startMonth: number, person: Person) => {
  if (type.unlimited || type.accrual === 'MANUAL') return [];
  const len = PERIOD_MONTHS[type.accrual];
  const joined = dayOf(person.joiningDate);
  const exited = person.exitDate ? dayOf(person.exitDate) : null;
  return periodsOf(year, startMonth, len).map((p) => ({ ...p, days: creditFor(type, p, len, joined, exited) }));
};

/**
 * Writes the credits due by `today` for one leave year (and, once that year has started, the
 * carry-forward from the year before and the expiry of what didn't carry). Every row has an
 * idempotency key, and duplicates are skipped by the database — safe to call on every read.
 */
export const ensureLedger = async (organizationId: string, startMonth: number, type: TypeRules, person: Person, year: number, today: string, depth = 0): Promise<void> => {
  if (type.unlimited) return;
  const rows: Prisma.LeaveLedgerEntryCreateManyInput[] = [];
  const kind = type.accrual === 'YEARLY_UPFRONT' ? 'GRANT' : 'ACCRUAL';
  for (const p of scheduleFor(type, year, startMonth, person)) {
    if (p.start > today) break;
    if (p.days > 0) {
      rows.push({ organizationId, employeeId: person.id, leaveTypeId: type.id, leaveYear: year, kind, days: p.days, idempotencyKey: `accrual:${type.id}:${person.id}:${year}:${p.index}`, note: `${kind === 'GRANT' ? 'Yearly allowance' : 'Credited'} for ${p.start.slice(0, 7)}` });
    }
  }
  const yearStart = monthStart(year, startMonth - 1);
  if (dayOf(person.joiningDate) < yearStart && today >= yearStart && depth < 3) {
    // Close the year before: what's left carries (up to the limit) and the rest expires.
    await ensureLedger(organizationId, startMonth, type, person, year - 1, today, depth + 1);
    const prev = await prisma.leaveLedgerEntry.aggregate({
      where: { organizationId, employeeId: person.id, leaveTypeId: type.id, leaveYear: year - 1, NOT: { kind: 'EXPIRED' } },
      _sum: { days: true },
    });
    const left = Math.max(round2(num(prev._sum.days)), 0);
    const carry = Math.min(left, num(type.carryForwardMax));
    if (carry > 0) {
      rows.push({ organizationId, employeeId: person.id, leaveTypeId: type.id, leaveYear: year, kind: 'CARRY_FORWARD', days: carry, idempotencyKey: `carry:${type.id}:${person.id}:${year}`, note: `Carried from ${year - 1}` });
    }
    if (left - carry > 0) {
      rows.push({ organizationId, employeeId: person.id, leaveTypeId: type.id, leaveYear: year - 1, kind: 'EXPIRED', days: -round2(left - carry), idempotencyKey: `expire:${type.id}:${person.id}:${year - 1}`, note: 'Not carried into the next leave year' });
    }
  }
  if (rows.length) await prisma.leaveLedgerEntry.createMany({ data: rows, skipDuplicates: true });
};

// ─── Context ───────────────────────────────────────────────────────────────

const EMPLOYEE_SELECT = {
  id: true,
  userId: true,
  firstName: true,
  lastName: true,
  status: true,
  employmentType: true,
  joiningDate: true,
  probationEndsOn: true,
  exitDate: true,
  locationId: true,
  manager: { select: { userId: true, firstName: true, lastName: true } },
} satisfies Prisma.EmployeeProfileSelect;

type Employee = Prisma.EmployeeProfileGetPayload<{ select: typeof EMPLOYEE_SELECT }>;
const nameOf = (p: { firstName: string; lastName: string | null }) => [p.firstName, p.lastName].filter(Boolean).join(' ');

const companyOf = async (organizationId: string) => {
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { timezone: true, leaveYearStartMonth: true, weekendDays: true } });
  if (!org) throw new LeaveError(404, 'Workspace not found');
  return { ...org, today: todayIn(org.timezone) };
};

const myEmployee = async (actor: LeaveActor) => {
  const employee = await prisma.employeeProfile.findFirst({ where: { organizationId: actor.organizationId, userId: actor.id }, select: EMPLOYEE_SELECT });
  if (!employee) throw new LeaveError(404, 'You have no employee record in this company yet. Ask HR to add you.', 'NO_EMPLOYEE');
  return employee;
};

const typeOf = async (organizationId: string, id: string) => {
  const type = await prisma.leaveType.findFirst({ where: { id, organizationId } });
  if (!type) throw new LeaveError(404, 'That leave type doesn’t exist.');
  return type;
};

// ─── Counting days ─────────────────────────────────────────────────────────

const offDaysFor = async (organizationId: string, locationId: string | null, from: string, to: string) => {
  const holidays = await prisma.holiday.findMany({
    where: { organizationId, isOptional: false, date: { gte: toDate(from), lte: toDate(to) }, OR: [{ locationId: null }, ...(locationId ? [{ locationId }] : [])] },
    select: { date: true, name: true },
  });
  return new Map(holidays.map((h) => [dayOf(h.date), h.name]));
};

export interface LeaveCount {
  days: number;
  sandwichDays: number;
  workingDays: number;
  // Off days inside the range (weekends and holidays), for the explanation.
  offDays: { day: string; why: string }[];
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * Counts a leave in days: working days only (not the company's weekend or holidays), half days
 * as 0.5. With the sandwich rule, weekends/holidays between two leave days count too — inside the
 * range, and in the gap to a back-to-back leave of the same person (e.g. Friday then Monday).
 */
export const countLeave = async (
  organizationId: string,
  weekendDays: number[],
  employee: Pick<Employee, 'id' | 'locationId'>,
  type: Pick<LeaveType, 'sandwich'>,
  input: Pick<ApplyInput, 'startDate' | 'endDate' | 'startHalf' | 'endHalf'>,
  ignoreRequestId?: string,
): Promise<LeaveCount> => {
  const { startDate, endDate } = input;
  const span = (toDate(endDate).getTime() - toDate(startDate).getTime()) / 86_400_000;
  if (span > 365) throw new LeaveError(400, 'A leave can be at most a year long.');
  // Look 14 days either side for the sandwich gap.
  const holidays = await offDaysFor(organizationId, employee.locationId, addDays(startDate, -14), addDays(endDate, 14));
  const off = (day: string) => weekendDays.includes(weekday(day)) || holidays.has(day);
  const why = (day: string) => holidays.get(day) ?? WEEKDAY_NAMES[weekday(day)]!;

  const all: string[] = [];
  for (let d = startDate; d <= endDate; d = addDays(d, 1)) all.push(d);
  const working = all.filter((d) => !off(d));
  if (!working.length) throw new LeaveError(400, 'Those days are already off (weekend or holiday) — no leave needed.', 'NOTHING_TO_TAKE');
  const first = working[0]!;
  const last = working[working.length - 1]!;

  let days = working.length;
  const oneDay = first === last;
  if (oneDay) {
    if (input.startHalf || input.endHalf) days = 0.5;
  } else {
    if (input.startHalf && startDate === first) days -= 0.5;
    if (input.endHalf && endDate === last) days -= 0.5;
  }

  let sandwichDays = 0;
  if (type.sandwich) {
    sandwichDays += all.filter((d) => d > first && d < last && off(d)).length;
    const neighbours = await prisma.leaveRequest.findMany({
      where: {
        organizationId,
        employeeId: employee.id,
        status: { in: ['PENDING', 'APPROVED'] },
        ...(ignoreRequestId ? { id: { not: ignoreRequestId } } : {}),
        OR: [{ endDate: { gte: toDate(addDays(first, -14)), lt: toDate(first) } }, { startDate: { gt: toDate(last), lte: toDate(addDays(last, 14)) } }],
      },
      select: { startDate: true, endDate: true, startHalf: true, endHalf: true },
    });
    // Backwards: off days right before the first leave day, then a leave that ends on the working day before them.
    const halfStart = input.startHalf && (oneDay || startDate === first);
    if (!halfStart) {
      const gap: string[] = [];
      let d = addDays(first, -1);
      while (off(d) && gap.length < 14) {
        gap.push(d);
        d = addDays(d, -1);
      }
      if (gap.length && neighbours.some((n) => dayOf(n.endDate) === d && !n.endHalf)) sandwichDays += gap.length;
    }
    const halfEnd = input.endHalf && (oneDay || endDate === last);
    if (!halfEnd) {
      const gap: string[] = [];
      let d = addDays(last, 1);
      while (off(d) && gap.length < 14) {
        gap.push(d);
        d = addDays(d, 1);
      }
      if (gap.length && neighbours.some((n) => dayOf(n.startDate) === d && !n.startHalf)) sandwichDays += gap.length;
    }
  }

  return {
    days: round2(days + sandwichDays),
    sandwichDays,
    workingDays: working.length,
    offDays: all.filter(off).map((day) => ({ day, why: why(day) })),
  };
};

// ─── Balances ──────────────────────────────────────────────────────────────

export interface Balance {
  leaveType: { id: string; name: string; code: string; color: string | null; unlimited: boolean; isPaid: boolean };
  leaveYear: number;
  credited: number;
  carriedForward: number;
  used: number;
  pending: number;
  balance: number;
  available: number;
  nextCredit: { on: string; days: number } | null;
  // Why the credit is lower than the full rate (joined this year, or added by HR only), in words.
  why: string | null;
}

const sumKinds = (rows: { kind: string; _sum: { days: Prisma.Decimal | null } }[], ...kinds: string[]) => round2(rows.filter((r) => kinds.includes(r.kind)).reduce((s, r) => s + num(r._sum.days), 0));

const pendingDays = async (organizationId: string, employeeId: string, leaveTypeId: string, from: string, to: string, ignoreRequestId?: string) => {
  const agg = await prisma.leaveRequest.aggregate({
    where: { organizationId, employeeId, leaveTypeId, status: 'PENDING', startDate: { gte: toDate(from), lte: toDate(to) }, ...(ignoreRequestId ? { id: { not: ignoreRequestId } } : {}) },
    _sum: { days: true },
  });
  return round2(num(agg._sum.days));
};

const balanceOf = async (organizationId: string, startMonth: number, today: string, type: LeaveType, employee: Person, year: number): Promise<Balance> => {
  await ensureLedger(organizationId, startMonth, type, employee, year, today);
  const rows = await prisma.leaveLedgerEntry.groupBy({ by: ['kind'], where: { organizationId, employeeId: employee.id, leaveTypeId: type.id, leaveYear: year }, _sum: { days: true } });
  const yearStart = monthStart(year, startMonth - 1);
  const yearEnd = addDays(monthStart(year + 1, startMonth - 1), -1);
  const pending = await pendingDays(organizationId, employee.id, type.id, yearStart, yearEnd);
  const balance = sumKinds(rows, 'GRANT', 'ACCRUAL', 'CARRY_FORWARD', 'ADJUSTMENT', 'USED', 'REVERSAL', 'EXPIRED');
  // The next credit may be in the next leave year (e.g. someone who joined in the last month).
  const next = [...scheduleFor(type, year, startMonth, employee), ...scheduleFor(type, year + 1, startMonth, employee)].find((p) => p.start > today && p.days > 0);
  const joined = dayOf(employee.joiningDate);
  const yearStart0 = monthStart(year, startMonth - 1);
  const why = type.unlimited
    ? null
    : type.accrual === 'MANUAL'
      ? 'Added by HR only (for example comp off for extra days worked).'
      : type.prorate && joined > yearStart0
        ? `You joined on ${dayText(joined)}, so this year’s credit is only for the months after that (the joining month counts if you joined by the 15th).`
        : null;
  return {
    leaveType: { id: type.id, name: type.name, code: type.code, color: type.color, unlimited: type.unlimited, isPaid: type.isPaid },
    leaveYear: year,
    credited: sumKinds(rows, 'GRANT', 'ACCRUAL', 'ADJUSTMENT'),
    carriedForward: sumKinds(rows, 'CARRY_FORWARD'),
    used: -sumKinds(rows, 'USED', 'REVERSAL'),
    pending,
    balance,
    available: type.unlimited ? 0 : round2(balance - pending),
    nextCredit: next ? { on: next.start, days: next.days } : null,
    why,
  };
};

/** Credits still to come between today (exclusive) and `until` (inclusive) in `year`. */
const creditsBefore = (type: LeaveType, year: number, startMonth: number, person: Person, today: string, until: string) =>
  round2(
    scheduleFor(type, year, startMonth, person)
      .filter((p) => p.start > today && p.start <= until)
      .reduce((s, p) => s + p.days, 0),
  );

/** Whose balances may the actor see: their own; people admins anyone's; a manager their direct reports'. */
const assertCanSee = async (actor: LeaveActor, employeeId: string) => {
  const employee = await prisma.employeeProfile.findFirst({ where: { id: employeeId, organizationId: actor.organizationId }, select: { ...EMPLOYEE_SELECT } });
  if (!employee) throw new LeaveError(404, 'Employee not found');
  if (employee.userId === actor.id || isPeopleAdmin(actor.role) || employee.manager?.userId === actor.id) return employee;
  throw new LeaveError(404, 'Employee not found');
};

export const listBalances = async (actor: LeaveActor, employeeId?: string) => {
  const company = await companyOf(actor.organizationId);
  const employee = employeeId ? await assertCanSee(actor, employeeId) : await myEmployee(actor);
  const year = leaveYearOf(company.today, company.leaveYearStartMonth);
  const types = await prisma.leaveType.findMany({ where: { organizationId: actor.organizationId, archivedAt: null }, orderBy: { name: 'asc' } });
  const applies = types.filter((t) => !t.employmentTypes.length || t.employmentTypes.includes(employee.employmentType));
  const balances: Balance[] = [];
  for (const type of applies) balances.push(await balanceOf(actor.organizationId, company.leaveYearStartMonth, company.today, type, employee, year));
  return {
    employee: { id: employee.id, name: nameOf(employee), joiningDate: dayOf(employee.joiningDate), onProbationUntil: employee.probationEndsOn && dayOf(employee.probationEndsOn) >= company.today ? dayOf(employee.probationEndsOn) : null },
    leaveYear: { year, start: monthStart(year, company.leaveYearStartMonth - 1), end: addDays(monthStart(year + 1, company.leaveYearStartMonth - 1), -1) },
    balances,
  };
};

// ─── Checking a request ────────────────────────────────────────────────────

const dayText = (d: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(toDate(d));
const daysText = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
const PERIOD_WORD: Record<LeavePeriod, string> = { MONTH: 'a month', QUARTER: 'a quarter', HALF_YEAR: 'every six months', YEAR: 'a year' };

export interface Quote extends LeaveCount {
  leaveType: { id: string; name: string; requiresApproval: boolean };
  approver: { userId: string; name: string } | null;
  // Balance after this leave (null for unlimited types).
  balanceAfter: number | null;
  problems: string[];
}

/**
 * Every rule for one leave, checked in code. Returns the count and the problems (empty = it can
 * be applied). Used for the live preview, for applying, and for Pimon's card.
 */
export const quoteLeave = async (actor: LeaveActor, input: ApplyInput, employee?: Employee): Promise<Quote> => {
  const company = await companyOf(actor.organizationId);
  const me = employee ?? (await myEmployee(actor));
  const type = await typeOf(actor.organizationId, input.leaveTypeId);
  const problems: string[] = [];
  if (type.archivedAt) problems.push(`${type.name} isn’t offered any more.`);
  if (me.status === 'EXITED' || me.status === 'INVITED') problems.push('Only people working here can apply for leave.');
  if (type.employmentTypes.length && !type.employmentTypes.includes(me.employmentType)) problems.push(`${type.name} isn’t for your kind of contract.`);
  if (!type.allowHalfDay && (input.startHalf || input.endHalf)) problems.push(`${type.name} can’t be taken as half days.`);

  const probationEnd = me.probationEndsOn ? dayOf(me.probationEndsOn) : null;
  if (!type.allowedDuringProbation && probationEnd && input.startDate <= probationEnd) {
    problems.push(`${type.name} can’t be taken during probation — yours ends on ${dayText(probationEnd)}.`);
  }
  const eligibleFrom = addDays(dayOf(me.joiningDate), type.minTenureDays);
  if (type.minTenureDays > 0 && input.startDate < eligibleFrom) problems.push(`${type.name} can be taken from ${dayText(eligibleFrom)} (${type.minTenureDays} days after joining).`);
  if (type.noticeDays > 0 && input.startDate < addDays(company.today, type.noticeDays)) {
    problems.push(`Apply for ${type.name} at least ${daysText(type.noticeDays)} ahead — the earliest start is ${dayText(addDays(company.today, type.noticeDays))}.`);
  }
  if (type.noticeDays === 0 && input.startDate < addDays(company.today, -30)) problems.push('Leave can be applied for at most 30 days after the day.');

  const year = leaveYearOf(input.startDate, company.leaveYearStartMonth);
  if (leaveYearOf(input.endDate, company.leaveYearStartMonth) !== year) {
    const nextStart = monthStart(year + 1, company.leaveYearStartMonth - 1);
    problems.push(`This leave crosses into the next leave year. Apply in two parts: up to ${dayText(addDays(nextStart, -1))}, then from ${dayText(nextStart)}.`);
  }

  const count = await countLeave(actor.organizationId, company.weekendDays, me, type, input);
  if (type.maxConsecutiveDays && count.days > type.maxConsecutiveDays) problems.push(`${type.name} is at most ${daysText(type.maxConsecutiveDays)} at a time.`);

  if (type.limitDays && type.limitPeriod) {
    const p = periodHolding(input.startDate, company.leaveYearStartMonth, LIMIT_MONTHS[type.limitPeriod]);
    const taken = await prisma.leaveRequest.aggregate({
      where: { organizationId: actor.organizationId, employeeId: me.id, leaveTypeId: type.id, status: { in: ['PENDING', 'APPROVED'] }, startDate: { gte: toDate(p.start), lte: toDate(p.end) } },
      _sum: { days: true },
    });
    const already = round2(num(taken._sum.days));
    const limit = num(type.limitDays);
    if (already + count.days > limit) {
      problems.push(`${type.name} is at most ${daysText(limit)} ${PERIOD_WORD[type.limitPeriod]}. ${already ? `You’ve already used or asked for ${daysText(already)} between ${dayText(p.start)} and ${dayText(p.end)}.` : `This leave is ${daysText(count.days)}.`}`);
    }
  }

  let balanceAfter: number | null = null;
  if (!type.unlimited) {
    const b = await balanceOf(actor.organizationId, company.leaveYearStartMonth, company.today, type, me, year);
    const coming = creditsBefore(type, year, company.leaveYearStartMonth, me, company.today, input.startDate);
    balanceAfter = round2(b.available + coming - count.days);
    if (balanceAfter < 0 && !type.allowNegative) {
      problems.push(`Not enough ${type.name}: you’ll have ${daysText(round2(b.available + coming))} by then and this needs ${daysText(count.days)}.`);
    }
  }

  const overlap = await prisma.leaveRequest.findFirst({
    where: { organizationId: actor.organizationId, employeeId: me.id, status: { in: ['PENDING', 'APPROVED'] }, startDate: { lte: toDate(input.endDate) }, endDate: { gte: toDate(input.startDate) } },
    select: { startDate: true, endDate: true },
  });
  if (overlap) problems.push(`You already have leave from ${dayText(dayOf(overlap.startDate))} to ${dayText(dayOf(overlap.endDate))}.`);

  const approverId = me.manager?.userId && me.manager.userId !== me.userId ? me.manager.userId : null;
  const approverActive = approverId ? await prisma.organizationMembership.findFirst({ where: { organizationId: actor.organizationId, userId: approverId, isActive: true }, select: { id: true } }) : null;

  return {
    ...count,
    leaveType: { id: type.id, name: type.name, requiresApproval: type.requiresApproval },
    approver: approverActive && me.manager ? { userId: approverId!, name: nameOf(me.manager) } : null,
    balanceAfter,
    problems,
  };
};

// ─── Requests ──────────────────────────────────────────────────────────────

const REQUEST_SELECT = {
  id: true,
  startDate: true,
  endDate: true,
  startHalf: true,
  endHalf: true,
  days: true,
  sandwichDays: true,
  reason: true,
  status: true,
  approverUserId: true,
  decidedAt: true,
  decisionNote: true,
  cancelledAt: true,
  createdAt: true,
  leaveType: { select: { id: true, name: true, code: true, color: true } },
  employee: { select: { id: true, userId: true, firstName: true, lastName: true } },
  approver: { select: { user: { select: { firstName: true, lastName: true } } } },
  decidedBy: { select: { user: { select: { firstName: true, lastName: true } } } },
} satisfies Prisma.LeaveRequestSelect;

type RequestRow = Prisma.LeaveRequestGetPayload<{ select: typeof REQUEST_SELECT }>;

const toRequest = (r: RequestRow, actor: LeaveActor, today: string) => {
  const mine = r.employee.userId === actor.id;
  const start = dayOf(r.startDate);
  return {
    id: r.id,
    startDate: start,
    endDate: dayOf(r.endDate),
    startHalf: r.startHalf,
    endHalf: r.endHalf,
    days: num(r.days),
    sandwichDays: num(r.sandwichDays),
    reason: r.reason,
    status: r.status,
    leaveType: r.leaveType,
    employee: { id: r.employee.id, userId: r.employee.userId, name: nameOf(r.employee) },
    approver: r.approver ? nameOf(r.approver.user) : null,
    decidedBy: r.decidedBy ? nameOf(r.decidedBy.user) : null,
    decidedAt: r.decidedAt,
    decisionNote: r.decisionNote,
    createdAt: r.createdAt,
    mine,
    canDecide: r.status === 'PENDING' && !mine && (r.approverUserId === actor.id || isPeopleAdmin(actor.role)),
    canCancel: (r.status === 'PENDING' && (mine || isPeopleAdmin(actor.role))) || (r.status === 'APPROVED' && ((mine && start > today) || isPeopleAdmin(actor.role))),
  };
};

export type LeaveRequestView = ReturnType<typeof toRequest>;

const rangeText = (start: string, end: string) => (start === end ? dayText(start) : `${dayText(start)} – ${dayText(end)}`);

const isOverlapError = (error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  return /LeaveRequest_no_overlap|23P01/.test(text);
};

const peopleAdminsExcept = async (organizationId: string, userId: string | null) =>
  (await prisma.organizationMembership.findMany({ where: { organizationId, isActive: true, role: { in: PEOPLE_ADMIN_ROLES }, ...(userId ? { userId: { not: userId } } : {}) }, select: { userId: true } })).map((m) => m.userId);

const changed = (organizationId: string, userIds: (string | null | undefined)[], id: string) => {
  const to = [...new Set(userIds.filter((u): u is string => !!u))];
  if (to.length) emitToUsers(organizationId, to, 'leave:changed', { id });
};

export const applyLeave = async (actor: LeaveActor, input: ApplyInput) => {
  const company = await companyOf(actor.organizationId);
  const me = await myEmployee(actor);
  const quote = await quoteLeave(actor, input, me);
  if (quote.problems.length) throw new LeaveError(400, quote.problems[0]!, 'LEAVE_RULE');
  const type = await typeOf(actor.organizationId, input.leaveTypeId);
  const year = leaveYearOf(input.startDate, company.leaveYearStartMonth);
  const auto = !type.requiresApproval;
  let row: RequestRow;
  try {
    row = await prisma.$transaction(async (tx) => {
      const created = await tx.leaveRequest.create({
        data: {
          organizationId: actor.organizationId,
          employeeId: me.id,
          leaveTypeId: type.id,
          startDate: toDate(input.startDate),
          endDate: toDate(input.endDate),
          startHalf: input.startHalf,
          endHalf: input.endHalf,
          days: quote.days,
          sandwichDays: quote.sandwichDays,
          reason: input.reason ?? null,
          status: auto ? 'APPROVED' : 'PENDING',
          approverUserId: quote.approver?.userId ?? null,
          ...(auto ? { decidedAt: new Date(), decidedByUserId: actor.id, decisionNote: 'Approved automatically (this leave needs no approval)' } : {}),
        },
        select: REQUEST_SELECT,
      });
      if (auto && !type.unlimited) {
        await tx.leaveLedgerEntry.create({
          data: { organizationId: actor.organizationId, employeeId: me.id, leaveTypeId: type.id, leaveYear: year, kind: 'USED', days: -quote.days, leaveRequestId: created.id, idempotencyKey: `used:${created.id}`, createdByUserId: actor.id },
        });
      }
      return created;
    });
  } catch (error) {
    if (isOverlapError(error)) throw new LeaveError(409, 'You already have leave on one of those days.', 'OVERLAP');
    throw error;
  }

  const name = nameOf(me);
  const what = `${daysText(quote.days)} of ${type.name} (${rangeText(input.startDate, input.endDate)})`;
  const deciders = quote.approver ? [quote.approver.userId] : await peopleAdminsExcept(actor.organizationId, actor.id);
  await Promise.all(
    deciders.map((userId) =>
      notify({
        organizationId: actor.organizationId,
        userId,
        kind: auto ? 'leave.decided' : 'leave.requested',
        title: auto ? `${name} is off: ${what}` : `${name} asked for ${what}`,
        body: input.reason ?? null,
        entityType: 'LeaveRequest',
        entityId: row.id,
      }),
    ),
  );
  changed(actor.organizationId, [actor.id, ...deciders], row.id);
  return toRequest(row, actor, company.today);
};

const findRequest = async (actor: LeaveActor, id: string) => {
  const row = await prisma.leaveRequest.findFirst({ where: { id, organizationId: actor.organizationId }, select: { ...REQUEST_SELECT, leaveTypeId: true, employeeId: true } });
  if (!row) throw new LeaveError(404, 'Leave request not found');
  const mine = row.employee.userId === actor.id;
  // Visible to the person, their approver and people admins; anyone else gets 404.
  if (!mine && row.approverUserId !== actor.id && !isPeopleAdmin(actor.role)) throw new LeaveError(404, 'Leave request not found');
  return row;
};

export const decideLeave = async (actor: LeaveActor, id: string, approve: boolean, note?: string | null) => {
  const company = await companyOf(actor.organizationId);
  const row = await findRequest(actor, id);
  const view = toRequest(row, actor, company.today);
  if (row.status !== 'PENDING') throw new LeaveError(409, 'This request has already been decided.', 'ALREADY_DECIDED');
  if (!view.canDecide) throw new LeaveError(403, view.mine ? 'You can’t approve your own leave.' : 'Only their manager or HR can decide this.', 'FORBIDDEN');
  const type = await typeOf(actor.organizationId, row.leaveTypeId);
  const start = dayOf(row.startDate);
  const updated = await prisma.$transaction(async (tx) => {
    const { count } = await tx.leaveRequest.updateMany({
      where: { id, organizationId: actor.organizationId, status: 'PENDING' },
      data: { status: approve ? 'APPROVED' : 'REJECTED', decidedAt: new Date(), decidedByUserId: actor.id, decisionNote: note ?? null },
    });
    if (count === 0) throw new LeaveError(409, 'This request has already been decided.', 'ALREADY_DECIDED');
    if (approve && !type.unlimited) {
      await tx.leaveLedgerEntry.create({
        data: { organizationId: actor.organizationId, employeeId: row.employeeId, leaveTypeId: type.id, leaveYear: leaveYearOf(start, company.leaveYearStartMonth), kind: 'USED', days: -num(row.days), leaveRequestId: id, idempotencyKey: `used:${id}`, createdByUserId: actor.id },
      });
    }
    return tx.leaveRequest.findFirstOrThrow({ where: { id }, select: REQUEST_SELECT });
  });
  if (row.employee.userId) {
    await notify({
      organizationId: actor.organizationId,
      userId: row.employee.userId,
      kind: 'leave.decided',
      title: `Your ${type.name} (${rangeText(start, dayOf(row.endDate))}) was ${approve ? 'approved' : 'not approved'}`,
      body: note ?? null,
      entityType: 'LeaveRequest',
      entityId: id,
    });
  }
  changed(actor.organizationId, [actor.id, row.employee.userId, row.approverUserId], id);
  return toRequest(updated, actor, company.today);
};

export const cancelLeave = async (actor: LeaveActor, id: string) => {
  const company = await companyOf(actor.organizationId);
  const row = await findRequest(actor, id);
  const view = toRequest(row, actor, company.today);
  if (!view.canCancel) {
    throw new LeaveError(
      row.status === 'APPROVED' && view.mine ? 403 : 409,
      row.status === 'APPROVED' && view.mine ? 'This leave has started. Ask HR to cancel it.' : 'This request can’t be cancelled.',
      'CANNOT_CANCEL',
    );
  }
  const wasApproved = row.status === 'APPROVED';
  const type = await typeOf(actor.organizationId, row.leaveTypeId);
  const start = dayOf(row.startDate);
  const updated = await prisma.$transaction(async (tx) => {
    const { count } = await tx.leaveRequest.updateMany({ where: { id, organizationId: actor.organizationId, status: row.status }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
    if (count === 0) throw new LeaveError(409, 'This request changed meanwhile. Reload and try again.', 'CHANGED');
    if (wasApproved && !type.unlimited) {
      await tx.leaveLedgerEntry.create({
        data: { organizationId: actor.organizationId, employeeId: row.employeeId, leaveTypeId: type.id, leaveYear: leaveYearOf(start, company.leaveYearStartMonth), kind: 'REVERSAL', days: num(row.days), leaveRequestId: id, idempotencyKey: `reversal:${id}`, createdByUserId: actor.id },
      });
    }
    return tx.leaveRequest.findFirstOrThrow({ where: { id }, select: REQUEST_SELECT });
  });
  const tell = view.mine ? row.approverUserId : row.employee.userId;
  if (tell && tell !== actor.id) {
    await notify({
      organizationId: actor.organizationId,
      userId: tell,
      kind: 'leave.cancelled',
      title: view.mine ? `${nameOf(row.employee)} cancelled their ${type.name} (${rangeText(start, dayOf(row.endDate))})` : `Your ${type.name} (${rangeText(start, dayOf(row.endDate))}) was cancelled by HR`,
      entityType: 'LeaveRequest',
      entityId: id,
    });
  }
  changed(actor.organizationId, [actor.id, row.employee.userId, row.approverUserId], id);
  return toRequest(updated, actor, company.today);
};

export type LeaveView = 'mine' | 'approvals' | 'team' | 'all';

export const listRequests = async (actor: LeaveActor, view: LeaveView) => {
  const company = await companyOf(actor.organizationId);
  const base = { organizationId: actor.organizationId };
  let where: Prisma.LeaveRequestWhereInput;
  if (view === 'mine') where = { ...base, employee: { userId: actor.id } };
  else if (view === 'approvals') {
    where = {
      ...base,
      status: 'PENDING',
      employee: { OR: [{ userId: null }, { userId: { not: actor.id } }] },
      OR: [{ approverUserId: actor.id }, ...(isPeopleAdmin(actor.role) ? [{ approverUserId: null }] : [])],
    };
  } else if (view === 'team') where = { ...base, employee: { manager: { userId: actor.id } } };
  else {
    if (!isPeopleAdmin(actor.role)) throw new LeaveError(403, 'Only HR, admins and the owner see everyone’s leave.', 'FORBIDDEN');
    where = base;
  }
  const rows = await prisma.leaveRequest.findMany({ where, orderBy: [{ startDate: 'desc' }], take: 200, select: REQUEST_SELECT });
  return rows.map((r) => toRequest(r, actor, company.today));
};

/** "You have N leave requests to decide" — for the nav badge. */
export const countApprovals = async (actor: LeaveActor) =>
  prisma.leaveRequest.count({
    where: {
      organizationId: actor.organizationId,
      status: 'PENDING',
      employee: { OR: [{ userId: null }, { userId: { not: actor.id } }] },
      OR: [{ approverUserId: actor.id }, ...(isPeopleAdmin(actor.role) ? [{ approverUserId: null }] : [])],
    },
  });

// ─── Leave types and adjustments (people admins) ───────────────────────────

const assertAdmin = (actor: LeaveActor) => {
  if (!isPeopleAdmin(actor.role)) throw new LeaveError(403, 'Only HR, admins and the owner set leave rules.', 'FORBIDDEN');
};

const typeData = (input: LeaveTypeInput) => ({
  ...input,
  description: input.description ?? null,
  color: input.color ?? null,
  maxConsecutiveDays: input.maxConsecutiveDays ?? null,
  limitDays: input.limitDays ?? null,
  limitPeriod: input.limitPeriod ?? null,
  // No balance → nothing to credit or carry.
  ...(input.unlimited ? { annualAllowance: 0, carryForwardMax: 0, accrual: 'MANUAL' as const, allowNegative: false } : {}),
  ...(input.accrual === 'MANUAL' && !input.unlimited ? { annualAllowance: 0 } : {}),
});

export const toLeaveType = (t: LeaveType) => ({
  id: t.id,
  name: t.name,
  code: t.code,
  description: t.description,
  color: t.color,
  isPaid: t.isPaid,
  unlimited: t.unlimited,
  annualAllowance: num(t.annualAllowance),
  accrual: t.accrual,
  prorate: t.prorate,
  carryForwardMax: num(t.carryForwardMax),
  allowedDuringProbation: t.allowedDuringProbation,
  minTenureDays: t.minTenureDays,
  employmentTypes: t.employmentTypes,
  noticeDays: t.noticeDays,
  allowHalfDay: t.allowHalfDay,
  maxConsecutiveDays: t.maxConsecutiveDays,
  limitDays: t.limitDays == null ? null : num(t.limitDays),
  limitPeriod: t.limitPeriod,
  allowNegative: t.allowNegative,
  sandwich: t.sandwich,
  requiresApproval: t.requiresApproval,
  archived: !!t.archivedAt,
});

const isCodeTaken = (error: unknown) =>
  (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') || /LeaveType_organizationId_code_ci_key/.test(error instanceof Error ? error.message : '');

export const listLeaveTypes = async (actor: LeaveActor, includeArchived = false) => {
  const types = await prisma.leaveType.findMany({ where: { organizationId: actor.organizationId, ...(includeArchived && isPeopleAdmin(actor.role) ? {} : { archivedAt: null }) }, orderBy: [{ archivedAt: 'asc' }, { name: 'asc' }] });
  return types.map(toLeaveType);
};

export const createLeaveType = async (actor: LeaveActor, input: LeaveTypeInput) => {
  assertAdmin(actor);
  try {
    return toLeaveType(await prisma.leaveType.create({ data: { organizationId: actor.organizationId, ...typeData(input) } }));
  } catch (error) {
    if (isCodeTaken(error)) throw new LeaveError(409, `The code ${input.code} is already used by another leave type.`, 'CODE_TAKEN');
    throw error;
  }
};

export const updateLeaveType = async (actor: LeaveActor, id: string, input: LeaveTypeInput) => {
  assertAdmin(actor);
  await typeOf(actor.organizationId, id);
  try {
    // Credits already written stay (the ledger is history); new rules apply from now on.
    return toLeaveType(await prisma.leaveType.update({ where: { id }, data: typeData(input) }));
  } catch (error) {
    if (isCodeTaken(error)) throw new LeaveError(409, `The code ${input.code} is already used by another leave type.`, 'CODE_TAKEN');
    throw error;
  }
};

export const archiveLeaveType = async (actor: LeaveActor, id: string, archived: boolean) => {
  assertAdmin(actor);
  await typeOf(actor.organizationId, id);
  return toLeaveType(await prisma.leaveType.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } }));
};

export const adjustBalance = async (actor: LeaveActor, input: z.infer<typeof adjustSchema>) => {
  assertAdmin(actor);
  const company = await companyOf(actor.organizationId);
  const type = await typeOf(actor.organizationId, input.leaveTypeId);
  if (type.unlimited) throw new LeaveError(400, `${type.name} has no balance to adjust.`);
  const employee = await prisma.employeeProfile.findFirst({ where: { id: input.employeeId, organizationId: actor.organizationId }, select: { id: true, userId: true, firstName: true, lastName: true } });
  if (!employee) throw new LeaveError(404, 'Employee not found');
  const year = leaveYearOf(company.today, company.leaveYearStartMonth);
  await prisma.leaveLedgerEntry.create({
    data: { organizationId: actor.organizationId, employeeId: employee.id, leaveTypeId: type.id, leaveYear: year, kind: 'ADJUSTMENT', days: input.days, note: input.note, createdByUserId: actor.id },
  });
  if (employee.userId && employee.userId !== actor.id) {
    await notify({
      organizationId: actor.organizationId,
      userId: employee.userId,
      kind: 'leave.adjusted',
      title: `HR ${input.days > 0 ? 'added' : 'took off'} ${daysText(Math.abs(input.days))} of ${type.name}`,
      body: input.note,
      entityType: 'LeaveType',
      entityId: type.id,
    });
  }
  return listBalances(actor, employee.id);
};

/** Ledger lines for one balance — "why do I have 7.5 days?". */
export const ledgerFor = async (actor: LeaveActor, leaveTypeId: string, employeeId?: string) => {
  const company = await companyOf(actor.organizationId);
  const employee = employeeId ? await assertCanSee(actor, employeeId) : await myEmployee(actor);
  const type = await typeOf(actor.organizationId, leaveTypeId);
  const year = leaveYearOf(company.today, company.leaveYearStartMonth);
  await ensureLedger(actor.organizationId, company.leaveYearStartMonth, type, employee, year, company.today);
  const rows = await prisma.leaveLedgerEntry.findMany({
    where: { organizationId: actor.organizationId, employeeId: employee.id, leaveTypeId, leaveYear: year },
    orderBy: { createdAt: 'asc' },
    select: { id: true, kind: true, days: true, note: true, createdAt: true },
  });
  return rows.map((r) => ({ ...r, days: num(r.days) }));
};
