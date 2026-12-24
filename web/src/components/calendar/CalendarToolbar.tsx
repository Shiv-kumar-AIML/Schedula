import { CalendarDays, CalendarRange, ChevronLeft, ChevronRight, RefreshCw, Search, Square, X, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'

export type CalendarView = 'day' | 'week' | 'month'

const VIEWS: { key: CalendarView; label: string; icon: LucideIcon }[] = [
  { key: 'day', label: 'Day', icon: Square },
  { key: 'week', label: 'Week', icon: CalendarRange },
  { key: 'month', label: 'Month', icon: CalendarDays },
]

interface Props {
  title: string
  view: CalendarView
  onViewChange: (view: CalendarView) => void
  onPrev: () => void
  onNext: () => void
  onToday: () => void
  todayDisabled: boolean
  search: string
  onSearchChange: (value: string) => void
  loading: boolean
  onRefresh?: () => void
}

// The calendar card's own header: navigation on the left, search and the view switcher on the
// right. The switcher's highlight slides to the chosen view (the only motion here, and only
// when the person clicks; reduced motion turns it off).
export default function CalendarToolbar({ title, view, onViewChange, onPrev, onNext, onToday, todayDisabled, search, onSearchChange, loading, onRefresh }: Props) {
  const noun = view === 'day' ? 'day' : view
  const index = VIEWS.findIndex((v) => v.key === view)
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
      <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto sm:gap-3">
        <div className="flex shrink-0 items-center overflow-hidden rounded-[10px] border border-edge bg-card">
          <button type="button" onClick={onPrev} aria-label={`Previous ${noun}`} className="flex size-10 items-center justify-center text-muted-foreground transition-colors hover:bg-muted hover:text-brand-text">
            <ChevronLeft className="size-4" />
          </button>
          <span className="h-5 w-px bg-border" />
          <button type="button" onClick={onNext} aria-label={`Next ${noun}`} className="flex size-10 items-center justify-center text-muted-foreground transition-colors hover:bg-muted hover:text-brand-text">
            <ChevronRight className="size-4" />
          </button>
        </div>
        <button
          type="button"
          onClick={onToday}
          disabled={todayDisabled}
          className="h-10 shrink-0 rounded-[10px] border border-edge bg-card px-3.5 text-xs font-semibold max-sm:order-last text-muted-foreground transition-colors hover:bg-brand-soft hover:text-brand-text disabled:pointer-events-none disabled:opacity-50"
        >
          Today
        </button>
        <h2 className="truncate font-heading text-base font-bold max-sm:flex-1 sm:text-lg" aria-live="polite">
          {title}
        </h2>
        {onRefresh && (
          <button type="button" onClick={onRefresh} aria-label="Refresh calendar" title="Refresh" className="hidden size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground sm:flex hover:bg-muted hover:text-foreground">
            <RefreshCw className={cn('size-4', loading && 'animate-spin motion-reduce:animate-none')} />
          </button>
        )}
      </div>

      <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:gap-3">
        {/* On a phone one day is on screen: nothing to search. */}
        <div className="relative hidden w-52 sm:block">
          <Search className="pointer-events-none absolute top-1/2 left-3 z-10 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => onSearchChange(e.target.value)} placeholder="Search events…" aria-label="Search events" className="h-10 pr-8 pl-8" />
          {search && (
            <button type="button" onClick={() => onSearchChange('')} aria-label="Clear search" className="absolute top-1/2 right-2 flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:text-foreground">
              <X className="size-3.5" />
            </button>
          )}
        </div>
        <div role="group" aria-label="Calendar view" className="relative grid h-10 w-full shrink-0 grid-cols-3 pointer-coarse:h-11 rounded-full bg-muted p-[3px] sm:w-64">
          <span
            aria-hidden
            className="absolute top-[3px] bottom-[3px] left-[3px] w-[calc((100%-6px)/3)] rounded-full border border-edge bg-card shadow-[var(--shadow-1)] transition-transform duration-300 ease-out motion-reduce:transition-none"
            style={{ transform: `translateX(${index * 100}%)` }}
          />
          {VIEWS.map((v) => {
            const active = v.key === view
            return (
              <button
                key={v.key}
                type="button"
                aria-pressed={active}
                onClick={() => onViewChange(v.key)}
                className={cn('relative z-10 flex items-center justify-center gap-1.5 rounded-full text-sm font-semibold transition-colors', active ? 'text-brand-text' : 'text-muted-foreground hover:text-foreground')}
              >
                {v.label}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
