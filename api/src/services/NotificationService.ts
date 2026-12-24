import { Prisma } from '@prisma/client';
import type { OrganizationRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { emitToUsers } from '../realtime/socket';

// The in-app bell (docs/15_HR_DATA_MODEL.md §5). A route that changes something writes the
// notification here, which saves it and pushes it (push-only realtime: the socket never writes).
// The recipient must be a member of the organization — the composite foreign key refuses
// anyone else.

export interface NotificationInput {
  organizationId: string;
  userId: string;
  kind: string;
  title: string;
  body?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  // Jobs: one notification per key per company (a repeated run writes nothing).
  dedupeKey?: string;
}

/**
 * Every kind of notification a person can tune in Settings → Notifications.
 * - `required`: it asks the person to act, so it always reaches the bell (pop-up can be off).
 * - `popupOnly`: never saved to the bell (chat and calendar have their own badges); only the
 *   pop-up can be switched.
 * - `roles`: shown only to these roles (who can receive it at all).
 */
export const NOTIFICATION_KINDS: Record<string, { label: string; hint?: string; required?: boolean; popupOnly?: boolean; roles?: OrganizationRole[] }> = {
  'task.assigned': { label: 'A task is given to you', hint: 'Always in your bell', required: true },
  'task.done': { label: 'A task you gave or follow is done' },
  'task.comment': { label: 'Comments on your tasks' },
  'task.cancelled': { label: 'A task of yours is cancelled' },
  'employee.joined': { label: 'Someone joined through a link', hint: 'Their details wait for your review', roles: ['OWNER', 'ADMIN', 'HR'] },
  'employee.details_reported': { label: 'Someone says their job details need a fix', hint: 'Always in your bell', required: true, roles: ['OWNER', 'ADMIN', 'HR'] },
  'leave.requested': { label: 'Someone asks you for leave', hint: 'Always in your bell', required: true },
  'leave.decided': { label: 'Your leave is approved or turned down', hint: 'Always in your bell', required: true },
  'leave.cancelled': { label: 'A leave is cancelled' },
  'leave.adjusted': { label: 'HR changes your leave balance' },
  'employee.anniversary': { label: 'Your work anniversary' },
  'employee.anniversary_report': { label: 'A work anniversary in your team' },
  'chat.message': { label: 'New chat messages', hint: 'Chat always shows what’s unread', popupOnly: true },
  'call.incoming': { label: 'Someone calls you', hint: 'Rings if you’re free; an urgent call always rings', required: true },
  'meeting.urgent': { label: 'An urgent meeting needs you', hint: 'Always in your bell', required: true },
  'meeting.invited': { label: 'You’re invited to a meeting', hint: 'Always in your bell', required: true },
  'meeting.changed': { label: 'A meeting of yours is moved or cancelled' },
  'meeting.started': { label: 'A meeting you’re in has started' },
  'meeting.rsvp': { label: 'Someone answers your meeting invite' },
};

export type NotificationPreferenceView = { kind: string; label: string; hint: string | null; bell: boolean; popup: boolean; bellLocked: boolean; popupOnly: boolean };

const visibleKinds = (role: OrganizationRole) => Object.entries(NOTIFICATION_KINDS).filter(([, k]) => !k.roles || k.roles.includes(role));

/** This person's settings for every kind they can receive (defaults filled in). */
export const getNotificationPreferences = async (organizationId: string, userId: string, role: OrganizationRole): Promise<NotificationPreferenceView[]> => {
  const rows = await prisma.notificationPreference.findMany({ where: { organizationId, userId }, select: { kind: true, bell: true, popup: true } });
  const byKind = new Map(rows.map((r) => [r.kind, r]));
  return visibleKinds(role).map(([kind, k]) => {
    const row = byKind.get(kind);
    return {
      kind,
      label: k.label,
      hint: k.hint ?? null,
      bell: k.popupOnly ? false : k.required ? true : (row?.bell ?? true),
      popup: row?.popup ?? true,
      bellLocked: !!(k.required || k.popupOnly),
      popupOnly: !!k.popupOnly,
    };
  });
};

export class NotificationPreferenceError extends Error {}

export const setNotificationPreference = async (
  organizationId: string,
  userId: string,
  role: OrganizationRole,
  input: { kind: string; bell?: boolean; popup?: boolean },
) => {
  const def = Object.prototype.hasOwnProperty.call(NOTIFICATION_KINDS, input.kind) ? NOTIFICATION_KINDS[input.kind] : undefined;
  if (!def || (def.roles && !def.roles.includes(role))) throw new NotificationPreferenceError('Unknown kind of notification.');
  if (input.bell !== undefined && (def.required || def.popupOnly)) throw new NotificationPreferenceError('That one can’t be turned off in the bell.');
  const data = { ...(input.bell !== undefined ? { bell: input.bell } : {}), ...(input.popup !== undefined ? { popup: input.popup } : {}) };
  await prisma.notificationPreference.upsert({
    where: { organizationId_userId_kind: { organizationId, userId, kind: input.kind } },
    create: { organizationId, userId, kind: input.kind, ...data },
    update: data,
  });
  return getNotificationPreferences(organizationId, userId, role);
};

const NOTIFICATION_SELECT = { id: true, kind: true, title: true, body: true, entityType: true, entityId: true, readAt: true, createdAt: true } as const;

/** Saves and pushes a notification, unless the person turned this kind off (Settings). */
export const notify = async (input: NotificationInput) => {
  const def = NOTIFICATION_KINDS[input.kind];
  if (!def?.required) {
    const pref = await prisma.notificationPreference.findUnique({
      where: { organizationId_userId_kind: { organizationId: input.organizationId, userId: input.userId, kind: input.kind } },
      select: { bell: true },
    });
    if (pref && !pref.bell) return null;
  }
  let notification;
  try {
    notification = await prisma.notification.create({ data: input, select: NOTIFICATION_SELECT });
  } catch (error) {
    if (input.dedupeKey && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return null;
    throw error;
  }
  emitToUsers(input.organizationId, [input.userId], 'notification:new', { notification });
  return notification;
};

export const listNotifications = async (organizationId: string, userId: string, limit = 30) => {
  const [notifications, unreadCount] = await Promise.all([
    prisma.notification.findMany({ where: { organizationId, userId }, orderBy: { createdAt: 'desc' }, take: limit, select: NOTIFICATION_SELECT }),
    prisma.notification.count({ where: { organizationId, userId, readAt: null } }),
  ]);
  return { notifications, unreadCount };
};

/** Marks the given notifications (or all, when ids is omitted) of THIS user as read. */
export const markNotificationsRead = async (organizationId: string, userId: string, ids?: string[]) => {
  const { count } = await prisma.notification.updateMany({
    where: { organizationId, userId, readAt: null, ...(ids ? { id: { in: ids } } : {}) },
    data: { readAt: new Date() },
  });
  return count;
};
