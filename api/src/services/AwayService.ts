import { prisma } from '../lib/prisma';
import type { Person } from './calendar/CalendarService';
import type { BusyInterval } from './calendar/types';
import { dayRangeInZone, zonedToUtc } from './SchedulingService';

// When people are away: approved leave and company holidays, as times in each person's own
// timezone. Used wherever Skedula says who is free (docs/06 "Scheduling logic"). Colleagues learn
// only THAT someone is away — never which leave, nor why.

export interface AwayInterval extends BusyInterval {
  reason: 'leave' | 'holiday';
}

const DAY_MS = 86_400_000;
const dayOf = (d: Date) => d.toISOString().slice(0, 10);

/** Halfway through the working day: where a half-day leave starts or ends. */
const middleOfDay = (day: string, person: Pick<Person, 'timeZone' | 'workingHours'>) => {
  const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
  const mid = Math.round((minutes(person.workingHours.start) + minutes(person.workingHours.end)) / 2);
  const [y, m, d] = day.split('-').map(Number);
  return zonedToUtc(y!, m!, d!, Math.floor(mid / 60), mid % 60, person.timeZone);
};

export const awayTimes = async (organizationId: string, people: Person[], from: Date, to: Date): Promise<Map<string, AwayInterval[]>> => {
  const out = new Map<string, AwayInterval[]>(people.map((p) => [p.userId, []]));
  if (!people.length) return out;
  // Dates are floating days; a day's margin covers every timezone.
  const firstDay = new Date(`${dayOf(new Date(from.getTime() - DAY_MS))}T00:00:00Z`);
  const lastDay = new Date(`${dayOf(new Date(to.getTime() + DAY_MS))}T00:00:00Z`);
  const [employees, holidays] = await Promise.all([
    prisma.employeeProfile.findMany({
      where: { organizationId, userId: { in: people.map((p) => p.userId) } },
      select: {
        userId: true,
        locationId: true,
        leaveRequests: {
          where: { status: 'APPROVED', startDate: { lte: lastDay }, endDate: { gte: firstDay } },
          select: { startDate: true, endDate: true, startHalf: true, endHalf: true },
        },
      },
    }),
    // Optional holidays are the person's choice (they apply for leave), so they don't count.
    prisma.holiday.findMany({ where: { organizationId, isOptional: false, date: { gte: firstDay, lte: lastDay } }, select: { date: true, locationId: true } }),
  ]);
  const byUser = new Map(employees.map((e) => [e.userId, e]));
  for (const person of people) {
    const employee = byUser.get(person.userId);
    const list = out.get(person.userId)!;
    for (const leave of employee?.leaveRequests ?? []) {
      const range = dayRangeInZone(dayOf(leave.startDate), dayOf(leave.endDate), person.timeZone);
      const start = leave.startHalf ? middleOfDay(dayOf(leave.startDate), person) : range.start;
      const end = leave.endHalf ? middleOfDay(dayOf(leave.endDate), person) : range.end;
      if (end > start) list.push({ start, end, reason: 'leave' });
    }
    for (const holiday of holidays) {
      if (holiday.locationId && holiday.locationId !== employee?.locationId) continue;
      list.push({ ...dayRangeInZone(dayOf(holiday.date), dayOf(holiday.date), person.timeZone), reason: 'holiday' });
    }
    out.set(
      person.userId,
      list.filter((a) => a.start < to && a.end > from),
    );
  }
  return out;
};
