import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, CalendarCheck, CalendarX, Clock3, RefreshCw } from 'lucide-react'
import api from '@/lib/api'
import { useAuth } from '@/contexts/AuthContext'
import { apiErrorMessage, cn } from '@/lib/utils'
import { addDays, addMonths, allDayByDay, daysFrom, formatDay, formatTime, hourLabel, layoutDay, monthGrid, segmentsByDay, startOfWeek, toMinutes, weekdayOf, zonedParts } from '@/lib/zonedDate'
import type { CalendarEvent, EntryDraft, EventsResult, MyCalendar } from '@/types/calendar'
import { Button } from '@/components/ui/button'
import CalendarToolbar, { type CalendarView } from './CalendarToolbar'
import { CALENDAR_CHANGED_EVENT } from './entryDraft'
import CalendarFilters from './CalendarFilters'
import CalendarAgendaList from './CalendarAgendaList'
import CalendarEventDialog from './CalendarEventDialog'
import CalendarEventHoverCard, { type CalendarHover } from './CalendarEventHoverCard'
import { FILTERS, KIND_META, PROVIDER_NAME, kindOf, matchesFilter, timeText, type CalendarFilter } from './eventKinds'

// Your own calendar (layout after ai-tradesman's Calendar page): the calendar card with its
// toolbar on the left; on wide screens a side panel with your connection, "Show" filters with
// counts, Today and Coming up. Hover a meeting for a quick look, click it for the details.
// Only you see titles; colleagues and the scheduler only ever get busy times.

const VIEWS: CalendarView[] = ['day', 'week', 'month']
const VIEW_KEY = 'skedula.calendarView'
const HOUR_PX = 52
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

const initialView = (): CalendarView => {
  try {
    const saved = localStorage.getItem(VIEW_KEY)
    if (saved && (VIEWS as string[]).includes(saved)) return saved as CalendarView
  } catch {
    /* storage blocked: fall through */
  }
  // A week by default on wider screens (design 10); a single day on a phone.
  return window.matchMedia('(min-width: 768px)').matches ? 'week' : 'day'
}

const daysFor = (view: CalendarView, anchor: string) => (view === 'day' ? [anchor] : view === 'week' ? daysFrom(startOfWeek(anchor), 7) : monthGrid(anchor))

const noonOf = (key: string) => new Date(`${key}T12:00:00Z`)
const rangeLabel = (view: CalendarView, days: string[], anchor: string) => {
  if (view === 'day') return formatDay(anchor, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
  if (view === 'month') return formatDay(anchor, { month: 'long', year: 'numeric' })
  return new Intl.DateTimeFormat([], { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).formatRange(noonOf(days[0]), noonOf(days[days.length - 1]))
}

interface ChipHandlers {
  onOpen: (e: CalendarEvent) => void
  onHover: (h: CalendarHover | null) => void
  /** Add something new at this day (and time, in the day/week grid). */
  onCreate: (prefill: Partial<EntryDraft>) => void
}

const pad = (n: number) => String(n).padStart(2, '0')
/** "18:00" the way the person's device writes times ("6:00 PM"). */
const clock = (hm: string) => formatTime(`2000-01-01T${hm}:00Z`, 'UTC')
const hhmm = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`


/** One entry on the grid: tinted, with its kind's colour down the left edge. */
function EventChip({ event, timeZone, variant, height, past, handlers, style, className }: { event: CalendarEvent; timeZone: string; variant: 'block' | 'line'; height?: number; past?: boolean; handlers: ChipHandlers; style?: React.CSSProperties; className?: string }) {
  const meta = KIND_META[kindOf(event)]
  const tall = (height ?? 0) >= 60
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation() // not a click on the empty grid behind it
        handlers.onHover(null)
        handlers.onOpen(event)
      }}
      onMouseEnter={(e) => handlers.onHover({ event, rect: e.currentTarget.getBoundingClientRect() })}
      onMouseLeave={() => handlers.onHover(null)}
      aria-label={`${event.title}, ${timeText(event, timeZone)}`}
      style={style}
      className={cn(
        '@container block min-w-0 overflow-hidden rounded-md border-l-[3px] px-1.5 py-1 text-left transition-[filter] hover:brightness-95 focus-visible:ring-3 focus-visible:ring-brand/30 focus-visible:outline-none dark:hover:brightness-110',
        meta.chip,
        event.tentative && 'border-dashed',
        past && 'opacity-55',
        className,
      )}
    >
      {variant === 'block' ? (
        <>
          {tall && (
            <span className={cn('hidden items-center gap-1 @min-[64px]:flex', meta.text)}>
              <meta.icon className="size-3 shrink-0" strokeWidth={2.25} />
              <span className="truncate text-2xs font-bold">{event.tentative ? 'Needs your reply' : meta.label}</span>
            </span>
          )}
          <span className="flex min-w-0 items-center gap-1">
            {!tall && <meta.icon className={cn('size-3 shrink-0', meta.text)} strokeWidth={2.25} />}
            <span className="truncate text-2xs leading-tight font-semibold">{event.title}</span>
          </span>
          {(height ?? 0) >= 40 && <span className="block truncate text-2xs text-muted-foreground tabular-nums">{timeText(event, timeZone)}</span>}
        </>
      ) : (
        <span className="flex min-w-0 items-center justify-center gap-1 @min-[64px]:justify-start">
          <meta.icon className={cn('size-3 shrink-0', meta.text)} strokeWidth={2.25} />
          <span className="hidden min-w-0 flex-1 truncate text-2xs leading-tight font-semibold @min-[64px]:inline">{event.title}</span>
          {!event.allDay && <span className="hidden shrink-0 text-2xs text-muted-foreground tabular-nums @min-[150px]:inline">{formatTime(event.start, timeZone)}</span>}
        </span>
      )}
    </button>
  )
}

interface GridProps {
  days: string[]
  today: string
  nowMinutes: number
  timeZone: string
  events: CalendarEvent[]
  workingHours: MyCalendar['workingHours']
  onPickDay: (day: string) => void
  handlers: ChipHandlers
}

/** Day or week: an hour grid with your working hours shaded in and a "now" line. */
function TimeGrid({ days, today, nowMinutes, timeZone, events, workingHours, onPickDay, handlers }: GridProps) {
  const scroller = useRef<HTMLDivElement>(null)
  const segments = useMemo(() => segmentsByDay(events, timeZone), [events, timeZone])
  const allDay = useMemo(() => allDayByDay(events), [events])
  const hasAllDay = days.some((d) => allDay.get(d)?.length)
  const workStart = toMinutes(workingHours.start)
  const workEnd = toMinutes(workingHours.end)
  const cols = { gridTemplateColumns: `3.75rem repeat(${days.length}, minmax(0, 1fr))` }

  // Open at the start of the working day (or the first event, if earlier) — only when the shown
  // days change, not on every refresh.
  const firstDay = days[0]
  useEffect(() => {
    const earliest = Math.min(workStart, ...days.flatMap((d) => (segments.get(d) ?? []).map((s) => s.startMin)))
    if (scroller.current) scroller.current.scrollTop = Math.max(0, (earliest / 60 - 0.5) * HOUR_PX)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstDay, days.length])

  return (
    <div className="overflow-hidden rounded-xl border border-edge">
      <div className="grid border-b-[1.5px] border-edge bg-muted/50" style={cols}>
        <span />
        {days.map((day) => (
          <button
            key={day}
            type="button"
            onClick={() => onPickDay(day)}
            className="flex flex-col items-center gap-0.5 border-l border-border py-2 text-2xs font-bold tracking-wide text-muted-foreground uppercase hover:bg-muted"
            aria-label={formatDay(day, { weekday: 'long', day: 'numeric', month: 'long' })}
          >
            {formatDay(day, { weekday: 'short' })}
            <span className={cn('flex size-8 items-center justify-center rounded-full font-heading text-base font-extrabold tabular-nums normal-case', day === today ? 'bg-brand text-primary-foreground' : 'text-foreground')}>
              {formatDay(day, { day: 'numeric' })}
            </span>
          </button>
        ))}
      </div>

      {hasAllDay && (
        <div className="grid border-b-[1.5px] border-edge" style={cols}>
          <span className="self-center pr-2 text-right text-2xs font-medium whitespace-nowrap text-muted-foreground">All day</span>
          {days.map((day) => (
            <div key={day} className="min-w-0 space-y-1 border-l border-border p-1">
              {(allDay.get(day) ?? []).map((event) => (
                <EventChip key={event.id} event={event} timeZone={timeZone} variant="line" handlers={handlers} className="w-full" />
              ))}
            </div>
          ))}
        </div>
      )}

      <div ref={scroller} className="h-[clamp(24rem,calc(100dvh-19rem),46rem)] overflow-y-auto bg-card">
        <div className="relative grid" style={{ ...cols, height: 24 * HOUR_PX }}>
          <div className="relative">
            {Array.from({ length: 23 }, (_, i) => i + 1).map((h) => (
              <span key={h} className="absolute right-2 -translate-y-1/2 text-2xs font-medium text-muted-foreground tabular-nums" style={{ top: h * HOUR_PX }}>
                {hourLabel(h)}
              </span>
            ))}
          </div>
          <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 left-[3.75rem]">
            {Array.from({ length: 23 }, (_, i) => i + 1).map((h) => (
              <div key={h} className="absolute inset-x-0 border-t border-border/70" style={{ top: h * HOUR_PX }} />
            ))}
          </div>

          {days.map((day) => {
            const working = workingHours.days.includes(weekdayOf(day))
            return (
              <div
                key={day}
                // Click empty time to add something there (snapped to the half hour, one hour long).
                onClick={(e) => {
                  const y = e.clientY - e.currentTarget.getBoundingClientRect().top
                  const start = Math.min(Math.floor(((y / HOUR_PX) * 60) / 30) * 30, 23 * 60)
                  handlers.onCreate({ date: day, start: hhmm(start), end: hhmm(Math.min(start + 60, 23 * 60 + 45)) })
                }}
                title="Click to add something here"
                className={cn('relative min-w-0 cursor-cell border-l border-border', day === today && 'bg-brand/[0.04]')}
              >
                {working ? (
                  <>
                    <div aria-hidden className="absolute inset-x-0 top-0 bg-muted/50" style={{ height: (workStart / 60) * HOUR_PX }} />
                    <div aria-hidden className="absolute inset-x-0 bottom-0 bg-muted/50" style={{ top: (workEnd / 60) * HOUR_PX }} />
                  </>
                ) : (
                  <div aria-hidden className="absolute inset-0 bg-muted/50" />
                )}
                {layoutDay(segments.get(day) ?? []).map(({ seg, col, cols: n }) => {
                  const top = (seg.startMin / 60) * HOUR_PX
                  const height = Math.max(((seg.endMin - seg.startMin) / 60) * HOUR_PX, 22)
                  return (
                    <EventChip
                      key={`${seg.event.id}-${day}`}
                      event={seg.event}
                      timeZone={timeZone}
                      variant="block"
                      height={height}
                      past={day < today || (day === today && seg.endMin <= nowMinutes)}
                      handlers={handlers}
                      className="absolute"
                      style={{ top: top + 1, height: height - 2, left: `calc(${(col / n) * 100}% + 2px)`, width: `calc(${100 / n}% - 4px)` }}
                    />
                  )
                })}
                {day === today && (
                  <div aria-hidden className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-rose" style={{ top: (nowMinutes / 60) * HOUR_PX }}>
                    <span className="absolute -top-[5px] -left-[5px] size-2 rounded-full bg-rose" />
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

/** Month: six weeks, three entries a day; "+N more" opens that day. */
function MonthGrid({ days, anchor, today, timeZone, events, onPickDay, handlers }: GridProps & { anchor: string }) {
  const segments = useMemo(() => segmentsByDay(events, timeZone), [events, timeZone])
  const allDay = useMemo(() => allDayByDay(events), [events])
  const month = anchor.slice(0, 7)
  return (
    <div className="overflow-hidden rounded-xl border border-edge">
      <div className="grid grid-cols-7 border-b-[1.5px] border-edge bg-muted/50">
        {WEEKDAYS.map((d) => (
          <span key={d} className="py-2.5 text-center text-2xs font-bold tracking-wide text-muted-foreground uppercase">
            {d}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7 bg-card">
        {days.map((day, i) => {
          const items: CalendarEvent[] = [...(allDay.get(day) ?? []), ...(segments.get(day) ?? []).sort((a, b) => a.startMin - b.startMin).map((s) => s.event)]
          const outside = day.slice(0, 7) !== month
          const isToday = day === today
          return (
            <div
              key={day}
              onClick={() => handlers.onCreate({ date: day })}
              title="Click to add something on this day"
              className={cn('min-h-20 min-w-0 cursor-cell border-border p-1 sm:min-h-32', i % 7 && 'border-l', i >= 7 && 'border-t', outside && 'bg-muted/40', isToday && 'bg-brand/[0.05]')}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onPickDay(day)
                }}
                aria-label={`${formatDay(day, { weekday: 'long', day: 'numeric', month: 'long' })}${items.length ? `, ${items.length} event${items.length > 1 ? 's' : ''}` : ''}`}
                className={cn(
                  'mb-0.5 ml-0.5 flex size-7 items-center justify-center rounded-full text-xs font-semibold tabular-nums hover:bg-muted',
                  isToday ? 'bg-brand font-bold text-primary-foreground hover:bg-brand' : outside ? 'text-muted-foreground/60' : 'text-foreground',
                )}
              >
                {formatDay(day, { day: 'numeric' })}
              </button>
              <div className="space-y-0.5">
                {items.slice(0, 3).map((event) => (
                  <EventChip key={event.id} event={event} timeZone={timeZone} variant="line" past={day < today} handlers={handlers} className="w-full py-0.5" />
                ))}
                {items.length > 3 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      onPickDay(day)
                    }}
                    className="mx-0.5 rounded bg-brand/10 px-1.5 py-0.5 text-2xs font-bold text-brand-text hover:bg-brand/20">
                    +{items.length - 3} more
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** Your connection, top of the side panel (or above the calendar on smaller screens). */
function ConnectionCard({ me, status, onSettings }: { me: MyCalendar; status: MyCalendar['calendar']['status']; onSettings: () => void }) {
  const { continueWith } = useAuth()
  const { provider, email } = me.calendar
  const wh = me.workingHours
  const ok = status === 'connected'
  return (
    <section className="panel p-4" aria-label="Your calendar">
      <div className="flex items-start gap-3">
        <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-lg', ok ? 'bg-mint/15 text-mint' : 'bg-rose/15 text-wood-text')}>
          {ok ? <CalendarCheck className="size-5" /> : status === 'not_connected' ? <CalendarX className="size-5" /> : <AlertTriangle className="size-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-heading text-sm font-bold">
            {ok ? `${provider ? PROVIDER_NAME[provider] : 'Calendar'} connected` : status === 'reconnect' ? 'Calendar needs reconnecting' : status === 'unavailable' ? 'Calendar unavailable' : 'No calendar connected'}
          </p>
          <p className="text-xs text-muted-foreground">
            {ok
              ? email
              : status === 'reconnect'
                ? 'Sign in again to bring your meetings back.'
                : status === 'unavailable'
                  ? 'It couldn’t be read just now. Try again soon.'
                  : 'Connect it to see those meetings here too. Only you see them.'}
          </p>
        </div>
      </div>
      {(status === 'not_connected' || status === 'reconnect') && (
        <div className="mt-3 grid grid-cols-2 gap-2 xl:grid-cols-1">
          <Button size="sm" onClick={() => continueWith('google')}>
            {status === 'reconnect' && <RefreshCw />} {status === 'reconnect' ? 'Reconnect' : 'Connect Google'}
          </Button>
          <Button size="sm" variant="outline" onClick={() => continueWith('microsoft')}>
            {status === 'reconnect' ? 'Use Microsoft' : 'Connect Microsoft'}
          </Button>
        </div>
      )}
      <button type="button" onClick={onSettings} className="mt-3 flex w-full items-center gap-2 border-t border-border pt-3 text-left text-xs text-muted-foreground hover:text-foreground">
        <Clock3 className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">
          Working hours {clock(wh.start)} – {clock(wh.end)}
        </span>
        <span className="font-semibold text-brand-text">Edit</span>
      </button>
    </section>
  )
}

export default function MySchedule({
  me,
  onOpenSettings,
  onCreate,
  onEdit,
  version,
  side,
}: {
  me: MyCalendar
  onOpenSettings: () => void
  onCreate: (prefill: Partial<EntryDraft>) => void
  onEdit: (event: CalendarEvent) => void
  /** Bumped by the page after something is added/changed here, to reload. */
  version: number
  /** Shown first in the side column (the page's Find a time panel). */
  side?: ReactNode
}) {
  const timeZone = me.timeZone
  const [view, setViewState] = useState<CalendarView>(initialView)
  const [now, setNow] = useState(() => zonedParts(new Date(), timeZone))
  const today = now.key
  const [anchor, setAnchor] = useState(today)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<CalendarFilter>('ALL')
  const [details, setDetails] = useState<CalendarEvent | null>(null)
  const [hover, setHover] = useState<CalendarHover | null>(null)
  const [reloads, setReloads] = useState(0)
  const [result, setResult] = useState<{ key: string; data: EventsResult | null; error: string } | null>(null)
  const cache = useRef(new Map<string, EventsResult>())
  // Only devices with a real pointer get the hover card; on touch a tap opens the details.
  const canHover = useMemo(() => window.matchMedia('(hover: hover)').matches, [])

  const days = useMemo(() => daysFor(view, anchor), [view, anchor])
  const from = days[0]
  const to = days[days.length - 1]
  const rangeKey = `${from}|${to}|${reloads}|${version}`

  // A colleague added, changed or removed a meeting you're on: reload what's on screen.
  useEffect(() => {
    const reload = () => {
      cache.current.clear()
      setReloads((n) => n + 1)
    }
    window.addEventListener(CALENDAR_CHANGED_EVENT, reload)
    return () => window.removeEventListener(CALENDAR_CHANGED_EVENT, reload)
  }, [])

  useEffect(() => {
    const id = window.setInterval(() => setNow(zonedParts(new Date(), timeZone)), 60_000)
    return () => window.clearInterval(id)
  }, [timeZone])

  // The hover card is placed where the chip was; any scroll would leave it floating, so close it.
  useEffect(() => {
    if (!hover) return
    const close = () => setHover(null)
    window.addEventListener('scroll', close, true)
    return () => window.removeEventListener('scroll', close, true)
  }, [hover])

  // Always fetched: Skedula's own entries show even with no Google/Microsoft calendar connected.
  useEffect(() => {
    const cached = cache.current.get(rangeKey)
    let live = true
    const request = cached ? Promise.resolve(cached) : api.get<EventsResult>('/calendar/events', { params: { from, to } }).then(({ data }) => data)
    request
      .then((data) => {
        cache.current.set(rangeKey, data)
        if (live) setResult({ key: rangeKey, data, error: '' })
      })
      .catch((err) => live && setResult({ key: rangeKey, data: null, error: apiErrorMessage(err, 'Couldn’t load your calendar.') }))
    return () => {
      live = false
    }
  }, [rangeKey, from, to])

  const setView = (next: CalendarView) => {
    setViewState(next)
    try {
      localStorage.setItem(VIEW_KEY, next)
    } catch {
      /* not saved: fine */
    }
  }
  const step = (dir: 1 | -1) => setAnchor((a) => (view === 'day' ? addDays(a, dir) : view === 'week' ? addDays(a, 7 * dir) : addMonths(a, dir)))
  const pickDay = (day: string) => {
    setAnchor(day)
    setView('day')
  }

  const current = result?.key === rangeKey ? result : null
  const loading = !current
  const all = useMemo(() => current?.data?.events ?? [], [current])
  const status = current?.data?.status ?? me.calendar.status
  const provider = current?.data?.provider ?? me.calendar.provider

  // Search narrows what's on screen; filter counts are taken after it, so each count matches
  // what clicking that filter would show.
  const searched = useMemo(() => {
    const q = search.trim().toLowerCase()
    return q ? all.filter((e) => `${e.title} ${e.location ?? ''}`.toLowerCase().includes(q)) : all
  }, [all, search])
  const visible = useMemo(() => searched.filter((e) => matchesFilter(e, filter)), [searched, filter])
  const counts = useMemo(() => Object.fromEntries(FILTERS.map(({ key }) => [key, searched.filter((e) => matchesFilter(e, key)).length])) as Record<CalendarFilter, number>, [searched])

  // "Today" includes something that started earlier and is still going; "Coming up" is the next
  // few after today among the dates loaded.
  const { todays, upcoming } = useMemo(() => {
    const startOf = (e: CalendarEvent) => (e.allDay ? e.start : zonedParts(new Date(e.start), timeZone).key)
    const endOf = (e: CalendarEvent) => (e.allDay ? addDays(e.end, -1) : zonedParts(new Date(new Date(e.end).getTime() - 1), timeZone).key)
    const sorted = [...visible].sort((a, b) => startOf(a).localeCompare(startOf(b)) || Number(!a.allDay) - Number(!b.allDay) || a.start.localeCompare(b.start))
    return { todays: sorted.filter((e) => startOf(e) <= today && endOf(e) >= today), upcoming: sorted.filter((e) => startOf(e) > today).slice(0, 8) }
  }, [visible, today, timeZone])

  const handlers: ChipHandlers = { onOpen: setDetails, onHover: (h) => setHover(canHover ? h : null), onCreate }
  const grid: GridProps = { days, today, nowMinutes: now.minutes, timeZone, events: visible, workingHours: me.workingHours, onPickDay: pickDay, handlers }
  const dayLabel = (e: CalendarEvent) => formatDay(e.allDay ? e.start : zonedParts(new Date(e.start), timeZone).key, { weekday: 'short', day: 'numeric', month: 'short' })

  return (
    // From 1280px (xl) the side panel sits beside the calendar; narrower, it would squeeze the month
    // cells down to bare icons, so it goes underneath instead.
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_300px] 2xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-4">
        {/* Above the calendar only when it needs you; otherwise the calendar itself comes first. */}
        {(status === 'reconnect' || status === 'unavailable') && (
          <div className="xl:hidden">
            <ConnectionCard me={me} status={status} onSettings={onOpenSettings} />
          </div>
        )}
        {current?.error && <p className="rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">{current.error}</p>}

        <div className="panel min-w-0 p-3 sm:p-4">
          <CalendarToolbar
            title={rangeLabel(view, days, anchor)}
            view={view}
            onViewChange={setView}
            onPrev={() => step(-1)}
            onNext={() => step(1)}
            onToday={() => setAnchor(today)}
            todayDisabled={view === 'month' ? anchor.slice(0, 7) === today.slice(0, 7) : days.includes(today)}
            search={search}
            onSearchChange={setSearch}
            loading={loading}
            onRefresh={() => {
              cache.current.clear()
              setReloads((n) => n + 1)
            }}
          />
          {view === 'month' ? <MonthGrid {...grid} anchor={anchor} /> : <TimeGrid {...grid} />}
          <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>Times in {timeZone.replace(/_/g, ' ')}</span>
            {view !== 'month' && (
              <span className="inline-flex items-center gap-1.5">
                <span className="size-3 rounded-sm bg-muted" /> Outside your working hours
              </span>
            )}
            {!loading && !current?.error && !visible.length && (
              <span className="font-semibold">{search || filter !== 'ALL' ? 'Nothing matches on these dates.' : `Nothing on your calendar this ${view}.`}</span>
            )}
          </p>
        </div>
      </div>

      {/* Wide screens: a sticky column that scrolls on its own. Narrower: cards side by side under the calendar. */}
      <aside
        className="grid items-start gap-4 md:grid-cols-2 lg:grid-cols-3 xl:sticky xl:top-4 xl:block xl:max-h-[calc(100dvh-2rem)] xl:space-y-4 xl:overflow-y-auto"
        aria-label="Calendar side panel"
      >
        {side && <div className="md:col-span-2 lg:col-span-3">{side}</div>}
        <div className={cn((status === 'reconnect' || status === 'unavailable') && 'hidden xl:block')}>
          <ConnectionCard me={me} status={status} onSettings={onOpenSettings} />
        </div>
        <CalendarFilters active={filter} onChange={setFilter} counts={counts} />
        {todays.length > 0 && <CalendarAgendaList title="Today" events={todays} meta={(e) => timeText(e, timeZone)} onSelect={setDetails} />}
        {upcoming.length > 0 && <CalendarAgendaList title="Coming up" events={upcoming} meta={(e) => (e.allDay ? dayLabel(e) : `${dayLabel(e)}, ${formatTime(e.start, timeZone)}`)} onSelect={setDetails} />}
      </aside>

      <CalendarEventHoverCard hover={hover} timeZone={timeZone} provider={provider} />
      <CalendarEventDialog
        event={details}
        timeZone={timeZone}
        provider={provider}
        onClose={() => setDetails(null)}
        onEdit={(event) => {
          setDetails(null)
          onEdit(event)
        }}
      />
    </div>
  )
}
