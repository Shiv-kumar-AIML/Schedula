import type { AppNotification } from '@/types/employee'

/** Where a notification leads (the bell and its pop-ups), or null when there's nothing to open. */
export const notificationLink = (n: Pick<AppNotification, 'kind' | 'entityType' | 'entityId'>) => {
  const id = n.entityId ? encodeURIComponent(n.entityId) : null
  if (n.entityType === 'EmployeeProfile') return '/app/people'
  if (n.entityType === 'Task') return id && `/app/tasks?task=${id}`
  if (n.entityType === 'CalendarEntry') return id && `/app/meetings/${id}`
  if (n.kind.startsWith('leave.')) return '/app/leave'
  return null
}
