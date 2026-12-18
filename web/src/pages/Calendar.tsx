import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AlertTriangle, CalendarCheck, CalendarClock, CalendarPlus, CalendarX, Clock, RefreshCw, Search, Settings2, Sparkles, Users } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { useAuth } from '@/contexts/AuthContext'
import { usePageTitle } from '@/hooks/usePageTitle'
import { apiErrorMessage, cn } from '@/lib/utils'
import type { EntryDraft, MyCalendar, PersonAvailability, Slot, SlotsResult, WorkingHours } from '@/types/calendar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import PageHeader from '@/components/shared/PageHeader'
import PeoplePicker from '@/components/people/PeoplePicker'
import MySchedule from '@/components/calendar/MySchedule'
import EntryDialog from '@/components/calendar/EntryDialog'
import { draftFrom, newDraft } from '@/components/calendar/entryDraft'
import { zonedParts } from '@/lib/zonedDate'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'

const DAYS = [
  { n: 1, short: 'Mon' },
  { n: 2, short: 'Tue' },
  { n: 3, short: 'Wed' },
  { n: 4, short: 'Thu' },
  { n: 5, short: 'Fri' },
  { n: 6, short: 'Sat' },
  { n: 0, short: 'Sun' },
]
const DURATIONS = [15, 30, 45, 60, 90, 120]

// "YYYY-MM-DD" for a day offset from today, in the browser's own calendar.
const dayKey = (offset: number) => {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Days until the next Monday–Friday (from tomorrow), so the first search isn't on a weekend.
const nextWeekdayOffset = () => {
  const day = new Date().getDay()
  return day === 5 ? 3 : day === 6 ? 2 : 1
}

const spanText = (start: string, end: string, timeZone: string) => {
  const day = new Intl.DateTimeFormat([], { timeZone, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(start))
  const t = new Intl.DateTimeFormat([], { timeZone, hour: 'numeric', minute: '2-digit' })
  return { day, time: `${t.format(new Date(start))} – ${t.format(new Date(end))}` }
}

const PROVIDER_LABEL = { GOOGLE: 'Google Calendar', MICROSOFT: 'Outlook Calendar' } as const

function ConnectionCard({ data }: { data: MyCalendar }) {
  const { continueWith } = useAuth()
  const { status, provider, email } = data.calendar
  const slug = provider === 'MICROSOFT' ? 'microsoft' : 'google'
  return (
    <section className="panel p-5" aria-label="Your calendar">
      <h2 className="text-xs font-bold tracking-wider text-muted-foreground uppercase">Your calendar</h2>
      {status === 'connected' ? (
        <div className="mt-3 flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-mint/15 text-mint">
            <CalendarCheck className="size-5" />
          </span>
          <div className="min-w-0">
            <p className="font-bold">{provider ? PROVIDER_LABEL[provider] : 'Calendar'} connected</p>
            <p className="truncate text-sm text-muted-foreground">{email}</p>
            <p className="mt-2 text-sm text-muted-foreground">
              Your meeting details are shown only to you (and to Pimon when you ask it). Colleagues and the scheduler only see when you’re busy.
            </p>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-rose/15 text-rose">
            {status === 'reconnect' ? <AlertTriangle className="size-5" /> : <CalendarX className="size-5" />}
          </span>
          <div className="min-w-0">
            <p className="font-bold">{status === 'reconnect' ? 'Your calendar needs reconnecting' : 'No calendar connected'}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {status === 'reconnect'
                ? 'Access to your calendar stopped working. Sign in again to give Pimon access back.'
                : 'Sign in with Google or Microsoft so Pimon can see when you’re free. Until then, colleagues see your calendar as unknown.'}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" onClick={() => continueWith(slug)}>
                {status === 'reconnect' ? <RefreshCw /> : <CalendarCheck />} {status === 'reconnect' ? 'Reconnect' : 'Connect Google'}
              </Button>
              {status !== 'reconnect' && (
                <Button size="sm" variant="outline" onClick={() => continueWith('microsoft')}>
                  Connect Microsoft
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

function WorkingHoursCard({ data, onSaved }: { data: MyCalendar; onSaved: (d: MyCalendar) => void }) {
  const [days, setDays] = useState<number[]>(data.workingHours.days)
  const [start, setStart] = useState(data.workingHours.start)
  const [end, setEnd] = useState(data.workingHours.end)
  const [timeZone, setTimeZone] = useState(data.timeZone)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const zones = useMemo(() => {
    const list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? []
    return list.includes(data.timeZone) ? list : [data.timeZone, ...list]
  }, [data.timeZone])

  const toggle = (n: number) => {
    setDays((d) => (d.includes(n) ? d.filter((x) => x !== n) : [...d, n]))
    setError('')
  }

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!days.length) return setError('Pick at least one working day')
    if (end <= start) return setError('The day must end after it starts')
    setSaving(true)
    try {
      const { data: saved } = await api.put<{ workingHours: WorkingHours; timeZone: string }>('/calendar/working-hours', { days, start, end, timeZone })
      onSaved({ ...data, ...saved })
      toast.success('Working hours saved')
    } catch (err) {
      setError(apiErrorMessage(err, 'Couldn’t save your working hours.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={save} className="panel space-y-4 p-5" aria-label="Working hours" noValidate>
      <div>
        <h2 className="text-xs font-bold tracking-wider text-muted-foreground uppercase">Working hours</h2>
        <p className="mt-1 text-sm text-muted-foreground">Pimon only suggests meeting times inside everyone’s working hours.</p>
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Working days">
        {DAYS.map((d) => (
          <button
            key={d.n}
            type="button"
            aria-pressed={days.includes(d.n)}
            onClick={() => toggle(d.n)}
            className={cn(
              'h-9 min-w-12 rounded-lg border px-2 text-sm font-semibold transition-colors',
              days.includes(d.n) ? 'border-ink-edge bg-brand text-primary-foreground shadow-[var(--shadow-1)]' : 'border-edge bg-card text-muted-foreground hover:bg-muted',
            )}
          >
            {d.short}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="work-start">Starts</Label>
          <Input id="work-start" type="time" step={900} value={start} onChange={(e) => (setStart(e.target.value), setError(''))} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="work-end">Ends</Label>
          <Input id="work-end" type="time" step={900} value={end} onChange={(e) => (setEnd(e.target.value), setError(''))} />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="work-tz">Timezone</Label>
        <select
          id="work-tz"
          value={timeZone}
          onChange={(e) => setTimeZone(e.target.value)}
          className="h-11 w-full rounded-[10px] border border-input bg-card px-3 text-sm outline-none focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/20"
        >
          {zones.map((z) => (
            <option key={z} value={z}>
              {z.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
      </div>
      {error && <p className="text-sm font-medium text-destructive">{error}</p>}
      <Button type="submit" disabled={saving}>
        {saving ? 'Saving…' : 'Save working hours'}
      </Button>
    </form>
  )
}

/** Busy blocks per person across one day (07:00–21:00 in your timezone), with the found slots marked. */
function DayTimeline({ dayStart, timeZone, people, slots }: { dayStart: string; timeZone: string; people: PersonAvailability[]; slots: Slot[] }) {
  const from = new Date(dayStart).getTime() + 7 * 3600_000
  const to = new Date(dayStart).getTime() + 21 * 3600_000
  const pct = (iso: string) => Math.min(100, Math.max(0, ((new Date(iso).getTime() - from) / (to - from)) * 100))
  const hours = [8, 10, 12, 14, 16, 18, 20]
  const hourLabel = (h: number) => new Intl.DateTimeFormat([], { timeZone: 'UTC', hour: 'numeric' }).format(new Date(Date.UTC(2000, 0, 1, h)))
  const daySlots = slots.filter((s) => new Date(s.start).getTime() < to && new Date(s.end).getTime() > from)
  return (
    <div className="mt-5">
      <p className="mb-2 text-xs font-bold tracking-wider text-muted-foreground uppercase">
        {new Intl.DateTimeFormat([], { timeZone, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(from))} · your time
      </p>
      <div className="space-y-2">
        {people.map((p) => (
          <div key={p.userId} className="grid grid-cols-[6.5rem_1fr] items-center gap-3 sm:grid-cols-[9rem_1fr]">
            <span className="truncate text-sm font-semibold" title={p.name}>
              {p.name}
            </span>
            <div className="relative h-7 overflow-hidden rounded-md border border-edge bg-card">
              {p.busy === null ? (
                <div className="absolute inset-0 flex items-center bg-[repeating-linear-gradient(135deg,transparent_0_6px,var(--muted)_6px_12px)] px-2 text-[11px] font-semibold text-muted-foreground">
                  {p.status === 'reconnect' ? 'Needs to reconnect' : 'Calendar not connected'}
                </div>
              ) : (
                p.busy.map((b, i) => (
                  <span
                    key={i}
                    className="absolute inset-y-0 rounded-sm bg-rose/70"
                    style={{ left: `${pct(b.start)}%`, width: `${Math.max(0.6, pct(b.end) - pct(b.start))}%` }}
                    title={`Busy ${spanText(b.start, b.end, timeZone).time}`}
                  />
                ))
              )}
              {daySlots.map((s) => (
                <span key={s.start} className="absolute inset-y-0 border-x-2 border-brand bg-brand/20" style={{ left: `${pct(s.start)}%`, width: `${pct(s.end) - pct(s.start)}%` }} />
              ))}
            </div>
          </div>
        ))}
        <div className="grid grid-cols-[6.5rem_1fr] gap-3 sm:grid-cols-[9rem_1fr]">
          <span />
          <div className="relative h-4 text-[10px] text-muted-foreground">
            {hours.map((h) => (
              <span key={h} className="absolute -translate-x-1/2 tabular-nums" style={{ left: `${((h - 7) / 14) * 100}%` }}>
                {hourLabel(h)}
              </span>
            ))}
          </div>
        </div>
      </div>
      <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-3 rounded-sm bg-rose/70" /> Busy
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-3 rounded-sm border border-brand bg-brand/20" /> Suggested time
        </span>
      </p>
    </div>
  )
}

function FindATime({ me, onBook }: { me: MyCalendar; onBook: (prefill: Partial<EntryDraft>) => void }) {
  const { me: auth } = useAuth()
  const [people, setPeople] = useState<string[]>([])
  const [duration, setDuration] = useState(30)
  // Default: the next working day through the rest of that week.
  const [from, setFrom] = useState(() => dayKey(nextWeekdayOffset()))
  const [to, setTo] = useState(() => dayKey(nextWeekdayOffset() + 4))
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ slots: SlotsResult; availability: PersonAvailability[] } | null>(null)

  const search = async (event: FormEvent) => {
    event.preventDefault()
    if (to < from) return setError('“To” must be on or after “From”')
    setSearching(true)
    setError('')
    try {
      const myId = auth?.user.id
      const ids = [...new Set([...(myId ? [myId] : []), ...people])]
      const [slots, availability] = await Promise.all([
        api.post<SlotsResult>('/calendar/slots', { attendeeIds: people, durationMin: duration, from, to }),
        api.post<{ people: PersonAvailability[] }>('/calendar/availability', { userIds: ids, from, to: from }),
      ])
      setResult({ slots: slots.data, availability: availability.data.people })
    } catch (err) {
      setError(apiErrorMessage(err, 'Couldn’t check calendars right now.'))
    } finally {
      setSearching(false)
    }
  }

  const tz = result?.slots.timeZone ?? me.timeZone
  const names = result?.availability.filter((p) => p.userId !== auth?.user.id).map((p) => p.name.split(' ')[0]) ?? []
  const askPimon = `Find a time for a ${duration}-minute meeting with ${names.join(', ') || 'my team'}`

  return (
    <section className="tile-4 bento p-4" aria-label="Find a time">
      <div className="flex items-center gap-2">
        <CalendarClock className="size-4 text-brand-text" />
        <h2 className="text-xs font-bold tracking-wider uppercase">Find a time</h2>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">Pimon’s scheduler finds when everyone is free, in their working hours.</p>

      <form onSubmit={search} className="mt-4 space-y-4" noValidate>
        <div className="space-y-1.5">
          <p className="flex items-center gap-1.5 text-sm font-semibold">
            <Users className="size-4" /> Who {people.length > 0 && <span className="font-normal text-muted-foreground">({people.length} + you)</span>}
          </p>
          <PeoplePicker
            selected={people}
            onChange={setPeople}
            exclude={auth ? [auth.user.id] : []}
            emptyText="No colleagues here yet. Invite people from the People page to find a time together."
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2 space-y-1.5">
            <Label htmlFor="find-duration">Length</Label>
            <select
              id="find-duration"
              value={duration}
              onChange={(e) => setDuration(Number(e.target.value))}
              className="h-11 w-full rounded-[10px] border border-input bg-card px-3 text-sm outline-none focus-visible:border-brand"
            >
              {DURATIONS.map((d) => (
                <option key={d} value={d}>
                  {d < 60 ? `${d} minutes` : `${d / 60} hour${d > 60 ? 's' : ''}`}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="find-from">From</Label>
            <Input id="find-from" type="date" min={dayKey(0)} value={from} onChange={(e) => (setFrom(e.target.value), e.target.value > to && setTo(e.target.value))} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="find-to">To</Label>
            <Input id="find-to" type="date" min={from} max={dayKey(13)} value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>
        {error && <p className="text-sm font-medium text-destructive">{error}</p>}
        <Button type="submit" disabled={searching} className="w-full">
          <Search /> {searching ? 'Checking calendars…' : 'Find times'}
        </Button>
      </form>

      {result && (
        <div className="mt-5 border-t border-edge/60 pt-4">
          {result.slots.slots.length > 0 ? (
            <>
              <h3 className="text-sm font-bold">Best times</h3>
              <ul className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-1">
                {result.slots.slots.map((slot, i) => {
                  const { day, time } = spanText(slot.start, slot.end, tz)
                  return (
                    <li key={slot.start} className={cn('rounded-xl border bg-card p-3', i === 0 ? 'border-mint shadow-[var(--shadow-1)]' : 'border-edge')}>
                      <p className="text-xs font-bold text-muted-foreground uppercase">
                        {day}
                        {i === 0 && <span className="ml-2 rounded-full bg-mint/15 px-1.5 py-0.5 text-[10px] text-mint normal-case">Best</span>}
                      </p>
                      <p className="mt-0.5 font-heading text-base font-extrabold tabular-nums">{time}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{slot.reason}</p>
                      <Button
                        size="sm"
                        variant={i === 0 ? 'default' : 'outline'}
                        className="mt-3"
                        onClick={() => {
                          const a = zonedParts(new Date(slot.start), tz)
                          const b = zonedParts(new Date(slot.end), tz)
                          const t = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
                          onBook({ kind: 'MEETING', date: a.key, start: t(a.minutes), end: t(b.key === a.key ? b.minutes : 23 * 60 + 45), attendeeIds: people })
                        }}
                      >
                        <CalendarPlus /> Add to calendar
                      </Button>
                    </li>
                  )
                })}
              </ul>
            </>
          ) : (
            <div className="rounded-xl border border-edge bg-muted/50 p-4">
              <p className="font-bold">No time works for everyone in this range</p>
              {result.slots.closest ? (
                <p className="mt-1 text-sm text-muted-foreground">
                  Closest: {spanText(result.slots.closest.start, result.slots.closest.end, tz).day}, {spanText(result.slots.closest.start, result.slots.closest.end, tz).time} — {result.slots.closest.busy.join(', ')} busy then. Try more days or a shorter meeting.
                </p>
              ) : (
                <p className="mt-1 text-sm text-muted-foreground">Nobody’s working hours overlap on these days. Try other days.</p>
              )}
            </div>
          )}

          {result.slots.unknown.length > 0 && (
            <p className="mt-4 flex items-start gap-2 rounded-lg bg-rose/10 px-3 py-2 text-sm">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-rose" />
              <span>
                Couldn’t check {result.slots.unknown.map((u) => u.name).join(', ')} — {result.slots.unknown.length === 1 ? 'their calendar isn’t' : 'their calendars aren’t'} connected. These
                times only use the calendars Pimon could see.
              </span>
            </p>
          )}

          <DayTimeline dayStart={result.slots.range.start} timeZone={tz} people={result.availability} slots={result.slots.slots} />

          <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-border pt-4">
            <Clock className="size-4 text-muted-foreground" />
            <p className="min-w-0 flex-1 text-xs text-muted-foreground">“Add to calendar” puts it on Skedula’s calendar for everyone picked. Email invites and Google/Outlook come with booking.</p>
            <Button variant="outline" size="sm" nativeButton={false} render={<Link to={`/app/pimon?ask=${encodeURIComponent(askPimon)}`} />}>
              <Sparkles /> Ask Pimon
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}

export default function Calendar() {
  usePageTitle('Calendar')
  const [data, setData] = useState<MyCalendar | null>(null)
  // Old links (?tab=find / ?tab=settings) still land on the right thing.
  const [params, setParams] = useSearchParams()
  const [settingsOpen, setSettingsOpen] = useState(params.get('tab') === 'settings')
  const findRef = useRef<HTMLDivElement>(null)
  // The add/edit dialog, and a counter that makes the calendar reload after a save.
  const [draft, setDraft] = useState<EntryDraft | null>(null)
  const [version, setVersion] = useState(0)
  const create = (prefill: Partial<EntryDraft> = {}) => data && setDraft(newDraft(data.timeZone, prefill))

  useEffect(() => {
    api
      .get<MyCalendar>('/calendar/me')
      .then(({ data }) => setData(data))
      .catch((err) => toast.error(apiErrorMessage(err, 'Couldn’t load your calendar settings.')))
  }, [])

  const wantsFind = params.get('tab') === 'find'
  useEffect(() => {
    if (data && wantsFind) findRef.current?.scrollIntoView({ block: 'start' })
  }, [data, wantsFind])

  const openSettings = (open: boolean) => {
    setSettingsOpen(open)
    if (!open && params.get('tab')) setParams({}, { replace: true })
  }

  return (
    <div className="mx-auto max-w-[96rem]">
      <PageHeader
        title="Calendar"
        subtitle="Your meetings, your working hours, and the best times to meet."
        actions={
          data && (
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => openSettings(true)}>
                <Settings2 /> <span className="hidden sm:inline">Calendar settings</span>
              </Button>
              <Button onClick={() => create()}>
                <CalendarPlus /> New event
              </Button>
            </div>
          )
        }
      />
      {!data ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
          <Skeleton className="h-[32rem] rounded-xl" />
          <Skeleton className="h-80 rounded-xl" />
        </div>
      ) : (
        // Find a time leads the calendar's side column (design 10): beside it on wide screens, below it otherwise.
        <MySchedule
          key={data.timeZone + data.workingHours.start + data.workingHours.end + data.workingHours.days.join()}
          me={data}
          onOpenSettings={() => openSettings(true)}
          onCreate={create}
          onEdit={(event) => setDraft(draftFrom(event, data.timeZone))}
          version={version}
          side={
            <div ref={findRef} className="scroll-mt-6">
              <FindATime me={data} onBook={create} />
            </div>
          }
        />
      )}
      {data && (
        <Sheet open={settingsOpen} onOpenChange={openSettings}>
          <SheetContent side="right" className="w-[28rem] max-w-[94vw] overflow-y-auto p-5 sm:max-w-[28rem]">
            <SheetHeader className="p-0">
              <SheetTitle>Calendar settings</SheetTitle>
              <SheetDescription>Your connected calendar and the hours Pimon may book you in.</SheetDescription>
            </SheetHeader>
            <ConnectionCard data={data} />
            <WorkingHoursCard key={data.timeZone + data.workingHours.start} data={data} onSaved={setData} />
          </SheetContent>
        </Sheet>
      )}
      {data && (
        <EntryDialog
          draft={draft}
          timeZone={data.timeZone}
          onClose={() => setDraft(null)}
          onSaved={() => {
            setDraft(null)
            setVersion((v) => v + 1)
          }}
        />
      )}
    </div>
  )
}
