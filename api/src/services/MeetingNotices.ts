import { prisma } from '../lib/prisma';
import { emitToUsers } from '../realtime/socket';
import { peopleIn } from './calendar/CalendarService';
import { notify } from './NotificationService';

// Telling people about a meeting they're on: added, moved, taken off, cancelled (D45). Saved to
// their bell, so someone who was offline still finds out; times are written in each person's own
// timezone. `calendar:changed` only refreshes open pages.

export interface EntryNotice {
  id: string;
  title: string;
  allDay: boolean;
  startAt: Date;
  endAt: Date;
  startDate: string | null;
  urgent: boolean;
}

export const whenFor = (e: Pick<EntryNotice, 'allDay' | 'startAt' | 'endAt' | 'startDate'>, timeZone: string) => {
  if (e.allDay && e.startDate) {
    return `${new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${e.startDate}T12:00:00Z`))} (all day)`;
  }
  const day = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone }).format(e.startAt);
  const clock = (d: Date) => new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone }).format(d);
  return `${day}, ${clock(e.startAt)} – ${clock(e.endAt)}`;
};

/** Refreshes open calendars and lists of the people on an entry. */
export const pushCalendarChanged = (organizationId: string, userIds: string[], payload: { action: 'added' | 'changed' | 'removed'; entryId: string; title: string; by: string }) =>
  emitToUsers(organizationId, userIds, 'calendar:changed', payload);

const send = async (organizationId: string, entry: EntryNotice, userIds: string[], write: (when: string) => { kind: string; title: string; body: string | null }, link = true) => {
  if (!userIds.length) return;
  const zone = new Map((await peopleIn(organizationId, userIds)).map((p) => [p.userId, p.timeZone]));
  // Only people still in the workspace; one failed notice never fails the meeting.
  const results = await Promise.allSettled(
    userIds
      .filter((u) => zone.has(u))
      .map((userId) => notify({ organizationId, userId, ...write(whenFor(entry, zone.get(userId)!)), ...(link ? { entityType: 'CalendarEntry', entityId: entry.id } : {}) })),
  );
  for (const r of results) if (r.status === 'rejected') console.error('Meeting notice failed (non-fatal):', r.reason);
};

export const noticeInvited = (organizationId: string, by: string, entry: EntryNotice, userIds: string[]) =>
  send(organizationId, entry, userIds, (when) =>
    entry.urgent
      ? { kind: 'meeting.urgent', title: `Urgent: ${by} needs you in ${entry.title}`, body: when }
      : { kind: 'meeting.invited', title: `${by} invited you to ${entry.title}`, body: when },
  );

export const noticeMoved = (organizationId: string, by: string, entry: EntryNotice, userIds: string[]) =>
  send(organizationId, entry, userIds, (when) => ({ kind: 'meeting.changed', title: `${by} moved ${entry.title}`, body: `Now ${when}` }));

export const noticeRemoved = (organizationId: string, by: string, entry: EntryNotice, userIds: string[]) =>
  send(organizationId, entry, userIds, (when) => ({ kind: 'meeting.changed', title: `${by} took you off ${entry.title}`, body: when }), false);

export const noticeCancelled = (organizationId: string, by: string, entry: EntryNotice, userIds: string[]) =>
  send(organizationId, entry, userIds, (when) => ({ kind: 'meeting.changed', title: `${by} cancelled ${entry.title}`, body: `It was ${when}` }), false);

/** Chat cards about a removed meeting stay in the chat, saying it's gone. */
export const detachCards = (organizationId: string, entryId: string) =>
  prisma.message.updateMany({ where: { organizationId, meetingId: entryId }, data: { meetingId: null } });
