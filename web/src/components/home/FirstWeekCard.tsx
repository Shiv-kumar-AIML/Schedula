import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check } from 'lucide-react'
import api from '@/lib/api'
import { useAuth } from '@/contexts/AuthContext'
import { daysUntil, formatDay } from '@/lib/employees'
import { cn } from '@/lib/utils'
import type { ChecklistKey, MyEmployee } from '@/types/employee'
import { Button } from '@/components/ui/button'

/**
 * "Your first week" on Home (design C3). Shown for a month after joining while anything is
 * left. Every item is computed by the API from real data (teams, details, working hours, a
 * meeting with the manager, a message in a team channel) — nothing is ticked by hand.
 */
export default function FirstWeekCard({ onAskPimon }: { onAskPimon: (text: string) => void }) {
  const { me } = useAuth()
  // The owner created the workspace; the first-week list is for people who join it.
  const forJoiner = me?.role !== 'OWNER'
  const [data, setData] = useState<MyEmployee | null>(null)
  useEffect(() => {
    if (!forJoiner) return
    api
      .get<MyEmployee>('/employees/me')
      .then((r) => setData(r.data))
      .catch(() => setData(null))
  }, [forJoiner])
  if (!forJoiner || !data?.employee.joiningDate) return null
  const sinceJoining = -daysUntil(data.employee.joiningDate)
  const left = data.checklist.filter((c) => !c.done).length
  if (sinceJoining > 30 || left === 0) return null

  const manager = data.employee.manager?.name
  const items: Record<ChecklistKey, { title: string; detail: string; action?: { label: string; to?: string; ask?: string } }> = {
    teams: { title: 'Join your teams', detail: 'Your team channels are where the day-to-day happens', action: { label: 'Teams', to: '/app/teams' } },
    profile: { title: 'Add your emergency contact', detail: 'Only you and HR can see it', action: { label: 'Add', to: '/app/welcome' } },
    workingHours: { title: 'Set your working hours', detail: 'Pimon only suggests meetings inside them', action: { label: 'Set', to: '/app/calendar' } },
    meetManager: {
      title: `Meet your manager${manager ? `, ${manager}` : ''}`,
      detail: 'Pimon can find a time and set up a 30 min intro',
      action: { label: 'Ask Pimon', ask: `Set up a 30 minute intro with ${manager ?? 'my manager'} this week` },
    },
    sayHi: { title: 'Say hi in your team channel', detail: 'Your team was told you joined', action: { label: 'Open chat', to: '/app/chat' } },
  }
  const total = data.checklist.length
  const done = total - left

  return (
    <section className="tile-4 bento p-4 md:p-5" aria-label="Your first week">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 className="font-semibold">{sinceJoining < 0 ? `You start ${formatDay(data.employee.joiningDate, { weekday: 'long', day: 'numeric', month: 'short' })}` : 'Your first week'}</h2>
        <span className="text-xs text-muted-foreground tabular-nums">
          {done} of {total}
        </span>
      </div>
      <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-muted">
        <div className="bg-brand-gradient h-full" style={{ width: `${(done / total) * 100}%` }} />
      </div>
      <ul>
        {data.checklist.map(({ key, done: isDone }) => {
          const item = items[key]
          return (
            <li key={key} className="flex items-center gap-3 border-t border-edge/60 py-2.5 first:border-0">
              <span className={cn('flex size-5 shrink-0 items-center justify-center rounded-md border', isDone ? 'border-mint bg-mint text-white' : 'border-edge bg-card')} aria-hidden>
                {isDone && <Check className="size-3.5" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className={cn('text-sm font-medium', isDone && 'text-muted-foreground line-through decoration-1')}>
                  <span className="sr-only">{isDone ? 'Done: ' : 'To do: '}</span>
                  {item.title}
                </p>
                {!isDone && <p className="text-xs text-muted-foreground">{item.detail}</p>}
              </div>
              {!isDone && item.action && (
                item.action.to ? (
                  <Button size="sm" variant="outline" render={<Link to={item.action.to} />} nativeButton={false}>
                    {item.action.label}
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => onAskPimon(item.action!.ask!)}>
                    {item.action.label}
                  </Button>
                )
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
