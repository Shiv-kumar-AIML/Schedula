import { Bell } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { useNotificationStore } from '@/store/useNotificationStore'
import type { AppNotification } from '@/types/employee'

const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short' })
}

/** Where a notification leads. */
const linkFor = (n: AppNotification) =>
  n.entityType === 'EmployeeProfile' ? '/app/people' : n.entityType === 'Task' && n.entityId ? `/app/tasks?task=${encodeURIComponent(n.entityId)}` : null

/** The bell: what changed for you (someone joined, a detail to fix…). Opening it marks all read. */
export default function NotificationBell({ className }: { className?: string }) {
  const { items, unread, loaded, markAllRead } = useNotificationStore()
  const navigate = useNavigate()
  return (
    <Popover onOpenChange={(open) => open && void markAllRead()}>
      <PopoverTrigger
        render={<Button variant="ghost" size="icon" className={cn('relative', className)} aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} />}
      >
        <Bell className="size-4" />
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand px-1 text-[10px] leading-none font-bold text-primary-foreground tabular-nums ring-2 ring-sidebar">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-0">
        <div className="border-b border-edge px-4 py-3 text-sm font-semibold">Notifications</div>
        {!loaded ? (
          <p className="px-4 py-6 text-sm text-muted-foreground">Loading…</p>
        ) : items.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted-foreground">Nothing yet. When someone joins your team or a request needs you, it shows up here.</p>
        ) : (
          <ul className="max-h-96 overflow-y-auto py-1">
            {items.map((n) => {
              const to = linkFor(n)
              return (
                <li key={n.id}>
                  <button
                    type="button"
                    disabled={!to}
                    onClick={() => to && navigate(to)}
                    className="flex w-full gap-3 px-4 py-2.5 text-left enabled:hover:bg-muted"
                  >
                    <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-brand')} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{n.title}</span>
                      {n.body && <span className="block truncate text-xs text-muted-foreground">{n.body}</span>}
                      <span className="block text-[11px] text-muted-foreground">{ago(n.createdAt)}</span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  )
}
