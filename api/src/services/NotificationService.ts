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
}

const NOTIFICATION_SELECT = { id: true, kind: true, title: true, body: true, entityType: true, entityId: true, readAt: true, createdAt: true } as const;

export const notify = async (input: NotificationInput) => {
  const notification = await prisma.notification.create({ data: input, select: NOTIFICATION_SELECT });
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
