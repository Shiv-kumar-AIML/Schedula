import type { ReactNode } from 'react'
import { CalendarCheck, CalendarX } from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { avatarColor, cn, initials } from '@/lib/utils'
import type { Person } from '@/types/team'

export function PersonAvatar({ person, className }: { person: Pick<Person, 'name' | 'avatarUrl'>; className?: string }) {
  return (
    <Avatar className={cn('size-9', className)}>
      {person.avatarUrl && <AvatarImage src={person.avatarUrl} alt="" referrerPolicy="no-referrer" />}
      <AvatarFallback className="text-xs font-bold text-primary-foreground" style={{ background: avatarColor(person.name) }}>
        {initials(person.name)}
      </AvatarFallback>
    </Avatar>
  )
}

// Whether Pimon can see this person's availability — the thing that matters for scheduling.
export function CalendarStatus({ connected }: { connected: boolean }) {
  return connected ? (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-mint" title="Pimon can check this calendar">
      <CalendarCheck className="size-3.5" /> Calendar connected
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" title="Pimon can’t see when this person is free">
      <CalendarX className="size-3.5" /> No calendar
    </span>
  )
}

export default function PersonRow({ person, badge, actions, you }: { person: Person; badge?: ReactNode; actions?: ReactNode; you?: boolean }) {
  return (
    <li className="flex items-center gap-3 py-3">
      <PersonAvatar person={person} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">
          {person.name}
          {you && <span className="ml-1.5 text-xs font-normal text-muted-foreground">(you)</span>}
        </p>
        <p className="truncate text-sm text-muted-foreground">{person.email}</p>
      </div>
      <div className="hidden sm:block">
        <CalendarStatus connected={person.calendarConnected} />
      </div>
      {badge}
      {actions}
    </li>
  )
}
