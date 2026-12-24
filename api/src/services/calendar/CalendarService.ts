import type { ConnectedAccount } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { googleCalendar } from './google';
import { microsoftCalendar } from './microsoft';
import { accessTokenFor } from './tokens';
import { CalendarAuthError, type BusyInterval, type CalendarEvent, type CalendarProvider } from './types';
import { busyFromEntries, entriesInvolving } from '../CalendarEntryService';
import { awayTimes, type AwayInterval } from '../AwayService';

// Who is busy when, for people in one workspace. Reads only busy TIMES (free/busy), never event
// details, so it is safe to show to colleagues. Everything is scoped to the workspace: callers
// pass user ids that were checked to be active members.

export interface WorkingHours {
  days: number[]; // 0 = Sunday … 6 = Saturday, in the person's own timezone
  start: string; // "HH:MM"
  end: string;
}

export const DEFAULT_WORKING_HOURS: WorkingHours = { days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' };

/**
 * connected   — busy times were read
 * not_connected — no Google/Microsoft calendar connected (Pimon can't see when they're free)
 * reconnect   — the connection stopped working; the person must sign in again
 * unavailable — the provider failed just now; try again later
 */
export type CalendarStatus = 'connected' | 'not_connected' | 'reconnect' | 'unavailable';

export interface Person {
  userId: string;
  name: string;
  email: string;
  timeZone: string;
  workingHours: WorkingHours;
}

export interface PersonAvailability extends Person {
  status: CalendarStatus;
  provider: 'GOOGLE' | 'MICROSOFT' | null;
  /** Provider busy + Skedula entries + days away. null = nothing known at all. */
  busy: BusyInterval[] | null;
  /** Approved leave and company holidays (already part of `busy`). Never the kind of leave. */
  away: AwayInterval[];
  /** The Google/Microsoft calendar was read. False = unknown, even when Skedula entries add busy times. */
  calendarKnown: boolean;
}

const PROVIDERS: Record<'GOOGLE' | 'MICROSOFT', CalendarProvider> = { GOOGLE: googleCalendar, MICROSOFT: microsoftCalendar };

export const hasCalendarScope = (scopes: string[]) => scopes.some((s) => /calendar/i.test(s));

/** The account Pimon reads for this person: an active one with calendar access, most recently refreshed first. */
export const pickCalendarAccount = (accounts: ConnectedAccount[]) => {
  const withCalendar = accounts.filter((a) => hasCalendarScope(a.scopes));
  const active = withCalendar.filter((a) => a.status === 'active').sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  return { account: active[0] ?? null, needsReconnect: !active.length && withCalendar.length > 0 };
};

/** Active members of the workspace with their timezone and working hours. Unknown ids are dropped. */
export const peopleIn = async (organizationId: string, userIds: string[]): Promise<Person[]> => {
  const [memberships, org, prefs] = await Promise.all([
    prisma.organizationMembership.findMany({
      where: { organizationId, userId: { in: userIds }, isActive: true, user: { isActive: true } },
      select: { user: { select: { id: true, firstName: true, lastName: true, email: true, timezone: true } } },
    }),
    prisma.organization.findUnique({ where: { id: organizationId }, select: { timezone: true } }),
    prisma.userPreference.findMany({ where: { organizationId, userId: { in: userIds } } }),
  ]);
  const prefBy = new Map(prefs.map((p) => [p.userId, p]));
  return memberships.map(({ user }) => {
    const pref = prefBy.get(user.id);
    return {
      userId: user.id,
      name: [user.firstName, user.lastName].filter(Boolean).join(' '),
      email: user.email,
      timeZone: user.timezone || org?.timezone || 'UTC',
      workingHours: pref ? { days: pref.workDays, start: pref.workStart, end: pref.workEnd } : DEFAULT_WORKING_HOURS,
    };
  });
};

/**
 * Busy times for each person between `from` and `to`: their Google/Microsoft busy times plus
 * what's on Skedula's own calendar (meetings, blocked time) and the days they're away (approved
 * leave, company holidays). One person's failure never fails the rest; someone whose calendar
 * can't be read still gets what Skedula knows as busy. `excludeEntryId` leaves out one entry —
 * the meeting being moved must not clash with itself.
 */
export const availabilityFor = async (organizationId: string, people: Person[], from: Date, to: Date, opts: { excludeEntryId?: string } = {}): Promise<PersonAvailability[]> => {
  const ids = people.map((p) => p.userId);
  const [accounts, allEntries, awayBy] = await Promise.all([
    prisma.connectedAccount.findMany({ where: { userId: { in: ids } } }),
    entriesInvolving(organizationId, ids, from, to),
    awayTimes(organizationId, people, from, to),
  ]);
  const entries = allEntries.filter((e) => e.id !== opts.excludeEntryId);
  return Promise.all(
    people.map(async (person): Promise<PersonAvailability> => {
      const away = awayBy.get(person.userId) ?? [];
      const own = [...busyFromEntries(entries, person.userId), ...away.map(({ start, end }) => ({ start, end }))].sort((a, b) => a.start.getTime() - b.start.getTime());
      const unknown = (status: CalendarStatus, provider: PersonAvailability['provider']): PersonAvailability => ({
        ...person,
        status,
        provider,
        busy: own.length ? own : null,
        away,
        calendarKnown: false,
      });
      const { account, needsReconnect } = pickCalendarAccount(accounts.filter((a) => a.userId === person.userId));
      if (!account) return unknown(needsReconnect ? 'reconnect' : 'not_connected', null);
      try {
        const token = await accessTokenFor(account);
        const busy = await PROVIDERS[account.provider].getBusy(token, account.email, from, to);
        return { ...person, status: 'connected', provider: account.provider, busy: [...busy, ...own].sort((a, b) => a.start.getTime() - b.start.getTime()), away, calendarKnown: true };
      } catch (error) {
        const status: CalendarStatus = error instanceof CalendarAuthError ? 'reconnect' : 'unavailable';
        console.warn(`Calendar read failed for ${person.userId} (${account.provider}): ${error instanceof Error ? error.message : error}`);
        return unknown(status, account.provider);
      }
    }),
  );
};

/**
 * The signed-in person's OWN events (titles included) for their calendar view. There is no way to
 * ask for someone else's: colleagues only ever get busy times (availabilityFor).
 */
export const myEvents = async (
  userId: string,
  from: Date,
  to: Date,
): Promise<{ status: CalendarStatus; provider: 'GOOGLE' | 'MICROSOFT' | null; events: CalendarEvent[] }> => {
  const { account, needsReconnect } = pickCalendarAccount(await prisma.connectedAccount.findMany({ where: { userId } }));
  if (!account) return { status: needsReconnect ? 'reconnect' : 'not_connected', provider: null, events: [] };
  try {
    const token = await accessTokenFor(account);
    return { status: 'connected', provider: account.provider, events: await PROVIDERS[account.provider].listEvents(token, from, to) };
  } catch (error) {
    console.warn(`Calendar events read failed for ${userId} (${account.provider}): ${error instanceof Error ? error.message : error}`);
    return { status: error instanceof CalendarAuthError ? 'reconnect' : 'unavailable', provider: account.provider, events: [] };
  }
};

/** The signed-in person's own calendar connection, for the Calendar page and Home. */
export const myCalendarStatus = async (userId: string) => {
  const accounts = await prisma.connectedAccount.findMany({ where: { userId } });
  const { account, needsReconnect } = pickCalendarAccount(accounts);
  return {
    status: (account ? 'connected' : needsReconnect ? 'reconnect' : 'not_connected') as CalendarStatus,
    provider: account?.provider ?? accounts.find((a) => hasCalendarScope(a.scopes))?.provider ?? null,
    email: account?.email ?? null,
  };
};
