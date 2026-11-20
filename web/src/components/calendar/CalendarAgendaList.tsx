import { cn } from '@/lib/utils'
import type { CalendarEvent } from '@/types/calendar'
import { KIND_META, kindOf } from './eventKinds'

// "Today" and "Coming up" share this list so they never drift in style: the kind's icon, the
// title, and the kind + time underneath. A click opens the same details as the grid.
export default function CalendarAgendaList({ title, events, meta, onSelect }: { title: string; events: CalendarEvent[]; meta: (e: CalendarEvent) => string; onSelect: (e: CalendarEvent) => void }) {
  return (
    <section className="panel p-4" aria-label={title}>
      <h3 className="mb-2 font-heading text-[15px] font-bold text-brand-text">{title}</h3>
      <div className="space-y-0.5">
        {events.map((event) => {
          const k = KIND_META[kindOf(event)]
          return (
            <button key={event.id} type="button" onClick={() => onSelect(event)} className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-muted">
              <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg', k.tile)}>
                <k.icon className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold">{event.title}</span>
                <span className="block truncate text-xs">
                  <span className={cn('font-semibold', k.text)}>{event.tentative ? 'Needs your reply' : k.label}</span>
                  <span className="text-muted-foreground"> · {meta(event)}</span>
                </span>
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
