import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, MapPin, Plus, Search, Sparkles, Users, Video, X } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { useAuth } from '@/contexts/AuthContext'
import { usePageTitle } from '@/hooks/usePageTitle'
import { apiErrorMessage, cn } from '@/lib/utils'
import { zonedParts, startOfWeek, addDays } from '@/lib/zonedDate'
import { RSVP_LABEL, RSVP_TONE, dateBlock, dayHeading, dayKey, durationText, minutesLong, roomOpen, timeRange, untilText } from '@/lib/meetingFormat'
import { MEETINGS_CHANGED_EVENT, type MeetingSummary } from '@/types/meeting'
import { CALENDAR_CHANGED_EVENT, newDraft } from '@/components/calendar/entryDraft'
import type { EntryDraft } from '@/types/calendar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import PageHeader from '@/components/shared/PageHeader'
import EntryDialog from '@/components/calendar/EntryDialog'

// Meetings (docs/07, D42): every meeting you organise or are invited to. Upcoming ones open
// their video room 15 minutes before the start; past ones keep their chat and agenda.

type Tab = 'upcoming' | 'past'

/** Re-renders every 30 s so "in 12 min" and the Join button stay true while the page is open. */
function useNow() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(t)
  }, [])
  return now
}

function StatusChip({ m, now }: { m: MeetingSummary; now: number }) {
  if (m.status === 'LIVE') return <span className="inline-flex items-center gap-1 rounded-md bg-mint/15 px-2 py-0.5 text-2xs font-semibold text-mint">● Live now</span>
  if (m.status === 'ENDED') return <span className="rounded-md bg-muted px-2 py-0.5 text-2xs font-semibold text-muted-foreground">Ended</span>
  if (Date.parse(m.end) < now) return <span className="rounded-md bg-muted px-2 py-0.5 text-2xs font-semibold text-muted-foreground">Not held</span>
  if (m.urgent) return <span className="rounded-md bg-destructive/10 px-2 py-0.5 text-2xs font-semibold text-destructive">Urgent</span>
  return null
}

type Reply = 'ACCEPTED' | 'DECLINED'

function MeetingRow({ m, tz, now, onReply }: { m: MeetingSummary; tz: string; now: number; onReply: (response: Reply) => Promise<void> }) {
  const d = dateBlock(m.start, tz)
  const open = roomOpen(m, now)
  const [busy, setBusy] = useState(false)
  const invited = !m.isOrganizer && m.status !== 'ENDED' && Date.parse(m.end) > now
  const reply = async (response: Reply) => {
    setBusy(true)
    await onReply(response)
    setBusy(false)
  }
  return (
    <li className="flex flex-wrap items-center gap-3 border-b border-border px-3 py-3 last:border-0 sm:flex-nowrap">
      <div className="flex w-11 shrink-0 flex-col items-center leading-tight">
        <b className="text-lg tabular-nums">{d.day}</b>
        <span className="text-2xs font-semibold text-muted-foreground">{d.weekday}</span>
      </div>
      <Link to={`/app/meetings/${m.id}`} className="min-w-0 flex-1 rounded-md focus-visible:outline-2 focus-visible:outline-brand">
        <p className="flex flex-wrap items-center gap-2">
          <b className="break-words">{m.title}</b>
          <StatusChip m={m} now={now} />
        </p>
        <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
          <span>
            {timeRange(m, tz)}
            {!m.allDay && ` · ${durationText(minutesLong(m))}`}
          </span>
          {m.location && (
            <span className="max-w-48 truncate">
              <MapPin className="inline size-3.5" aria-hidden /> {m.location}
            </span>
          )}
          <span>
            <Users className="inline size-3.5" aria-hidden /> {m.attendeeCount} {m.attendeeCount === 1 ? 'person' : 'people'} · {m.instant ? (m.isOrganizer ? 'You called' : `${m.organizer.name} called`) : m.isOrganizer ? 'You organise' : `by ${m.organizer.name}`}
          </span>
        </p>
      </Link>
      {/* Waiting for you: answer right here, no need to open the meeting. */}
      {invited && m.myResponse !== 'PENDING' && (
        <span className={cn('rounded-md px-2 py-0.5 text-2xs font-semibold', RSVP_TONE[m.myResponse])}>{RSVP_LABEL[m.myResponse]}</span>
      )}
      {invited && m.myResponse === 'PENDING' && (
        <div className="flex gap-2 max-sm:order-last max-sm:w-full max-sm:pl-14" role="group" aria-label={`Are you going to ${m.title}?`}>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void reply('ACCEPTED')}>
            <Check className="text-mint" /> Going
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void reply('DECLINED')}>
            <X className="text-destructive" /> Can’t make it
          </Button>
        </div>
      )}
      {open ? (
        <Button size="sm" nativeButton={false} render={<Link to={`/app/meetings/${m.id}/room`} />}>
          <Video /> Join
        </Button>
      ) : (
        <Button size="sm" variant="outline" nativeButton={false} render={<Link to={`/app/meetings/${m.id}`} />}>
          Open
        </Button>
      )}
    </li>
  )
}

function NextUp({ m, tz, now }: { m: MeetingSummary; tz: string; now: number }) {
  const open = roomOpen(m, now)
  return (
    <div className="tile-1 bento mb-6 flex flex-wrap items-center gap-4 p-5">
      <div className="min-w-0 flex-1">
        <span className={cn('rounded-md px-2 py-0.5 text-2xs font-semibold', m.status === 'LIVE' ? 'bg-mint/15 text-mint' : 'bg-brand-soft text-brand-text')}>
          {m.status === 'LIVE' ? '● Live now' : Date.parse(m.start) <= now ? 'Now' : `Next · ${untilText(m.start, now)}`}
        </span>
        <h2 className="mt-2 truncate font-heading text-xl font-semibold">{m.title}</h2>
        <p className="text-sm text-muted-foreground">
          {dayHeading(m.start, tz)} · {timeRange(m, tz)} · {m.going} of {m.attendeeCount} going
        </p>
      </div>
      {open ? (
        <Button size="lg" nativeButton={false} render={<Link to={`/app/meetings/${m.id}/room`} />}>
          <Video /> Join room
        </Button>
      ) : (
        <div className="text-right">
          <Button size="lg" variant="outline" nativeButton={false} render={<Link to={`/app/meetings/${m.id}`} />}>
            Open
          </Button>
          {!m.allDay && <p className="mt-1 text-xs text-muted-foreground">You can join {untilText(m.joinOpensAt, now)}</p>}
        </div>
      )}
    </div>
  )
}

export default function Meetings() {
  usePageTitle('Meetings')
  const { me } = useAuth()
  const tz = me?.user.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone
  const now = useNow()
  const [tab, setTab] = useState<Tab>('upcoming')
  const [upcoming, setUpcoming] = useState<MeetingSummary[] | null>(null)
  const [past, setPast] = useState<MeetingSummary[] | null>(null)
  const [query, setQuery] = useState('')
  const [draft, setDraft] = useState<EntryDraft | null>(null)

  const load = useCallback((live: () => boolean = () => true) => {
    Promise.all([api.get<{ meetings: MeetingSummary[] }>('/meetings', { params: { when: 'upcoming' } }), api.get<{ meetings: MeetingSummary[] }>('/meetings', { params: { when: 'past' } })])
      .then(([u, p]) => {
        if (!live()) return
        setUpcoming(u.data.meetings)
        setPast(p.data.meetings)
      })
      .catch((err) => {
        if (!live()) return
        toast.error(apiErrorMessage(err, 'Could not load meetings.'))
        setUpcoming((v) => v ?? [])
        setPast((v) => v ?? [])
      })
  }, [])

  useEffect(() => {
    let live = true
    load(() => live)
    const onRemote = () => load(() => live)
    window.addEventListener(MEETINGS_CHANGED_EVENT, onRemote)
    window.addEventListener(CALENDAR_CHANGED_EVENT, onRemote)
    return () => {
      live = false
      window.removeEventListener(MEETINGS_CHANGED_EVENT, onRemote)
      window.removeEventListener(CALENDAR_CHANGED_EVENT, onRemote)
    }
  }, [load])

  const reply = async (m: MeetingSummary, response: Reply) => {
    try {
      await api.post(`/meetings/${encodeURIComponent(m.id)}/rsvp`, { response })
      setUpcoming((list) => list?.map((x) => (x.id === m.id ? { ...x, myResponse: response, going: x.going + (response === 'ACCEPTED' ? 1 : 0) } : x)) ?? list)
      const who = m.organizer.name.split(' ')[0]
      toast.success(response === 'ACCEPTED' ? `You’re going. ${who} has been told.` : `Got it — ${who} knows you can’t make it.`)
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not save your reply.'))
    }
  }

  // Figures from your own meetings only (this week = Monday–Sunday in your timezone).
  const stats = useMemo(() => {
    if (!upcoming || !past) return null
    const weekStart = startOfWeek(zonedParts(new Date(now), tz).key)
    const weekEnd = addDays(weekStart, 7)
    const inWeek = [...upcoming, ...past].filter((m) => {
      const k = dayKey(m.start, tz)
      return k >= weekStart && k < weekEnd
    })
    const toCome = inWeek.filter((m) => m.status !== 'ENDED' && Date.parse(m.end) > now).length
    const minutes = inWeek.filter((m) => !m.allDay && m.myResponse !== 'DECLINED').reduce((sum, m) => sum + minutesLong(m), 0)
    const waiting = upcoming.filter((m) => !m.isOrganizer && m.myResponse === 'PENDING').length
    return { week: inWeek.length, toCome, minutes, waiting }
  }, [upcoming, past, now, tz])

  const list = tab === 'upcoming' ? upcoming : past
  const q = query.trim().toLowerCase()
  const shown = (list ?? []).filter((m) => !q || m.title.toLowerCase().includes(q) || m.organizer.name.toLowerCase().includes(q) || (m.location ?? '').toLowerCase().includes(q))
  const groups = shown.reduce<{ key: string; heading: string; items: MeetingSummary[] }[]>((acc, m) => {
    const key = dayKey(m.start, tz)
    const last = acc[acc.length - 1]
    if (last?.key === key) last.items.push(m)
    else acc.push({ key, heading: dayHeading(m.start, tz, new Date(now)), items: [m] })
    return acc
  }, [])
  const next = upcoming?.find((m) => m.myResponse !== 'DECLINED')

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Meetings"
        subtitle="Join, reply to an invite, or plan a new one."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="lg" variant="outline" nativeButton={false} render={<Link to={`/app/pimon?ask=${encodeURIComponent('Book a 30-minute meeting this week with ')}`} />}>
              <Sparkles className="text-brand" /> Ask Pimon
            </Button>
            <Button size="lg" onClick={() => setDraft(newDraft(tz))}>
              <Plus /> New meeting
            </Button>
          </div>
        }
      />

      {stats ? (
        // On a phone the list itself comes first; the figures are for a wider screen.
        <ul className="mb-6 hidden grid-cols-3 gap-3 md:grid" aria-label="Your week">
          <li className="panel p-4">
            <small className="text-xs text-muted-foreground">This week</small>
            <p className="text-2xl font-semibold tabular-nums">
              {stats.week} <span className="text-sm font-normal text-muted-foreground">{stats.week === 1 ? 'meeting' : 'meetings'}</span>
            </p>
            <small className="text-xs text-muted-foreground">{stats.toCome} still to come</small>
          </li>
          <li className="panel p-4">
            <small className="text-xs text-muted-foreground">Time in meetings</small>
            <p className="text-2xl font-semibold tabular-nums">{durationText(stats.minutes)}</p>
            <small className="text-xs text-muted-foreground">this week</small>
          </li>
          <li className="panel p-4">
            <small className="text-xs text-muted-foreground">Waiting for your reply</small>
            <p className={cn('text-2xl font-semibold tabular-nums', stats.waiting > 0 && 'text-rose-text')}>{stats.waiting}</p>
            <small className="text-xs text-muted-foreground">{stats.waiting ? (stats.waiting === 1 ? 'invite to answer below' : 'invites to answer below') : 'all answered'}</small>
          </li>
        </ul>
      ) : (
        <div className="mb-6 hidden grid-cols-3 gap-3 md:grid">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24" />)}</div>
      )}

      {tab === 'upcoming' && next && <NextUp m={next} tz={tz} now={now} />}

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
          <TabsList>
            <TabsTrigger value="upcoming">Upcoming{upcoming ? ` ${upcoming.length}` : ''}</TabsTrigger>
            <TabsTrigger value="past">Past{past ? ` ${past.length}` : ''}</TabsTrigger>
          </TabsList>
        </Tabs>
        <label className="relative ml-auto w-full sm:w-72">
          <span className="sr-only">Search meetings</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input id="meeting-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search meetings" className="pl-9" />
        </label>
      </div>

      {!list ? (
        <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16" />)}</div>
      ) : groups.length === 0 ? (
        <div className="panel p-6 text-sm text-muted-foreground">
          {q
            ? 'No meeting matches that search.'
            : tab === 'upcoming'
              ? 'No meetings coming up. Press New meeting to plan one.'
              : 'Meetings you’ve had show up here, with their chat and agenda.'}
        </div>
      ) : (
        <div className="space-y-5">
          {groups.map((g) => (
            <section key={g.key} aria-label={g.heading}>
              <h2 className="mb-2 text-xs font-semibold text-muted-foreground">{g.heading}</h2>
              <ul className="panel">
                {g.items.map((m) => (
                  <MeetingRow key={m.id} m={m} tz={tz} now={now} onReply={(r) => reply(m, r)} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      <EntryDialog
        draft={draft}
        timeZone={tz}
        onClose={() => setDraft(null)}
        onSaved={() => {
          setDraft(null)
          load()
        }}
      />
    </div>
  )
}
