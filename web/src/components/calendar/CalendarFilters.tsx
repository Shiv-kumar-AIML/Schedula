import { cn } from '@/lib/utils'
import { FILTERS, type CalendarFilter } from './eventKinds'

// One filter at a time, with counts for the dates on screen. Only kinds that are there are
// offered, and with a single kind there is nothing to filter, so the card isn't shown.
export default function CalendarFilters({ active, onChange, counts }: { active: CalendarFilter; onChange: (f: CalendarFilter) => void; counts: Record<CalendarFilter, number> }) {
  const offered = FILTERS.filter(({ key }) => key === 'ALL' || key === active || counts[key] > 0)
  if (offered.length < 3 && active === 'ALL') return null
  return (
    <section className="panel p-4" aria-label="Show">
      <h3 className="mb-2 font-heading text-sm font-bold">Show</h3>
      <div className="space-y-0.5" role="radiogroup" aria-label="Calendar filter">
        {offered.map(({ key, label, icon: Icon, tile }) => {
          const selected = active === key
          const count = counts[key] ?? 0
          return (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(key)}
              className={cn('-mx-2 flex w-[calc(100%+1rem)] items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors', selected ? 'bg-brand-soft' : 'hover:bg-muted')}
            >
              <span className={cn('flex size-7 shrink-0 items-center justify-center rounded-lg', tile)}>
                <Icon className="size-3.5" />
              </span>
              <span className={cn('min-w-0 flex-1 truncate text-sm', selected ? 'font-semibold text-brand-text' : '')}>{label}</span>
              <span className={cn('min-w-[22px] shrink-0 rounded-full px-1.5 py-0.5 text-center text-2xs font-semibold tabular-nums', count > 0 ? tile : 'text-muted-foreground')}>{count}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
