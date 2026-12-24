import { useState } from 'react'
import { Bell } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { notificationLink } from '@/lib/notifications'
import { useNotificationStore } from '@/store/useNotificationStore'

const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short' })
}

/** The bell: what changed for you (someone joined, a detail to fix…). Opening it marks all read. */
export default function NotificationBell({ className }: { className?: string }) {
  const { items, unread, loaded, markAllRead } = useNotificationStore()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) void markAllRead()
      }}
    >
      <PopoverTrigger
        render={<Button variant="ghost" size="icon" className={cn('relative', className)} aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} />}
      >
        <Bell className="size-4" />
        {unread > 0 && (
          <span className="absolute top-0 right-0 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-brand px-1 text-2xs leading-none font-bold text-primary-foreground tabular-nums ring-2 ring-sidebar">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-0">
        <div className="border-b border-edge px-4 py-3 text-sm font-semibold">Notifications</div>
        {!loaded ? (
          <p className="px-4 py-6 text-sm text-muted-foreground">Loading…</p>
        ) : items.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted-foreground">Nothing new. Anything that needs you shows up here.</p>
        ) : (
          <ul className="max-h-96 overflow-y-auto py-1">
            {items.map((n) => {
              const to = notificationLink(n)
              return (
                <li key={n.id}>
                  <button
                    type="button"
                    disabled={!to}
                    onClick={() => {
                      if (!to) return
                      setOpen(false)
                      navigate(to)
                    }}
                    className="flex w-full gap-3 px-4 py-2.5 text-left enabled:hover:bg-muted"
                  >
                    <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-brand')} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{n.title}</span>
                      {n.body && <span className="line-clamp-2 text-xs text-muted-foreground">{n.body}</span>}
                      <span className="block text-2xs text-muted-foreground">{ago(n.createdAt)}</span>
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
