import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, CalendarClock, Check, MapPin, MessageSquare, Pencil, PhoneOff, Video, X } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { useAuth } from '@/contexts/AuthContext'
import { usePageTitle } from '@/hooks/usePageTitle'
import { apiErrorMessage, cn } from '@/lib/utils'
import { formatTime } from '@/lib/zonedDate'
import { RSVP_LABEL, RSVP_TONE, dayHeading, dayKey, draftFromMeeting, durationText, minutesLong, roomOpen, timeRange, untilText } from '@/lib/meetingFormat'
import { MEETINGS_CHANGED_EVENT, type MeetingDetail as Meeting } from '@/types/meeting'
import { CALENDAR_CHANGED_EVENT } from '@/components/calendar/entryDraft'
import type { EntryDraft } from '@/types/calendar'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { PersonAvatar } from '@/components/chat/ChatAvatar'
import EntryDialog from '@/components/calendar/EntryDialog'
import GuestList from '@/components/meetings/GuestList'
import MeetingDocuments from '@/components/meetings/MeetingDocuments'
import AskPimon from '@/components/meetings/AskPimon'

// One meeting (docs/07, D42): when, who's going, the agenda, and the way into its room and chat.

function Agenda({ m, onSaved }: { m: Meeting; onSaved: (m: Meeting) => void }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(m.agenda ?? '')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const save = async () => {
    if (text.length > 4000) return setError('Keep the agenda under 4000 characters')
    setSaving(true)
    try {
      const { data } = await api.put<{ meeting: Meeting }>(`/meetings/${encodeURIComponent(m.id)}/agenda`, { agenda: text })
      onSaved(data.meeting)
      setEditing(false)
      toast.success('Agenda saved. Everyone invited can see it.')
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not save the agenda.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="bento p-5" aria-labelledby="agenda-h">
      <div className="mb-2 flex items-center gap-2">
        <h2 id="agenda-h" className="flex-1 font-semibold">
          Agenda
        </h2>
        {m.isOrganizer && !editing && (
          <Button size="sm" variant="ghost" onClick={() => (setText(m.agenda ?? ''), setError(null), setEditing(true))}>
            <Pencil /> {m.agenda ? 'Edit' : 'Add'}
          </Button>
        )}
      </div>
      {editing ? (
        <>
          <Textarea
            id="meeting-agenda"
            value={text}
            rows={6}
            autoFocus
            onChange={(e) => (setText(e.target.value), setError(null))}
            placeholder={'1. What we’re deciding\n2. …'}
            aria-invalid={!!error}
          />
          {error && <p className="mt-1.5 text-xs text-destructive">{error}</p>}
          <div className="mt-3 flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button size="sm" disabled={saving} onClick={save}>
              <Check /> Save
            </Button>
          </div>
        </>
      ) : m.agenda ? (
        <p className="text-sm whitespace-pre-wrap">{m.agenda}</p>
      ) : (
        <p className="text-sm text-muted-foreground">{m.isOrganizer ? 'No agenda yet. Add a few lines so people come prepared.' : 'The organiser hasn’t added an agenda.'}</p>
      )}
    </section>
  )
}

export default function MeetingDetail() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const { me } = useAuth()
  const tz = me?.user.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone
  const [m, setM] = useState<Meeting | null>(null)
  const [missing, setMissing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState<EntryDraft | null>(null)
  const [now, setNow] = useState(() => Date.now())
  usePageTitle(m?.title ?? 'Meeting')

  const load = useCallback(
    (live: () => boolean = () => true) =>
      api
        .get<{ meeting: Meeting }>(`/meetings/${encodeURIComponent(id)}`)
        .then(({ data }) => live() && (setM(data.meeting), setMissing(false)))
        .catch((err) => {
          if (!live()) return
          if (err?.response?.status === 404 || err?.response?.status === 400) setMissing(true)
          else toast.error(apiErrorMessage(err, 'Could not load the meeting.'))
        }),
    [id],
  )

  useEffect(() => {
    let live = true
    void load(() => live)
    const onRemote = () => void load(() => live)
    window.addEventListener(MEETINGS_CHANGED_EVENT, onRemote)
    window.addEventListener(CALENDAR_CHANGED_EVENT, onRemote)
    const t = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => {
      live = false
      window.removeEventListener(MEETINGS_CHANGED_EVENT, onRemote)
      window.removeEventListener(CALENDAR_CHANGED_EVENT, onRemote)
      window.clearInterval(t)
    }
  }, [load])

  const rsvp = async (response: 'ACCEPTED' | 'DECLINED') => {
    if (!m) return
    setBusy(true)
    try {
      const { data } = await api.post<{ meeting: Meeting }>(`/meetings/${encodeURIComponent(m.id)}/rsvp`, { response })
      setM(data.meeting)
      toast.success(response === 'ACCEPTED' ? `You’re going. ${m.organizer.name.split(' ')[0]} has been told.` : `Got it — ${m.organizer.name.split(' ')[0]} knows you can’t make it.`)
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not save your reply.'))
    } finally {
      setBusy(false)
    }
  }

  const end = async () => {
    if (!m) return
    setBusy(true)
    try {
      const { data } = await api.post<{ meeting: Meeting }>(`/meetings/${encodeURIComponent(m.id)}/end`)
      setM(data.meeting)
      toast.success('Meeting ended for everyone.')
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not end the meeting.'))
    } finally {
      setBusy(false)
    }
  }

  if (missing)
    return (
      <div className="mx-auto max-w-3xl">
        <div className="panel p-8 text-center">
          <h1 className="font-heading text-2xl">Meeting not found</h1>
          <p className="mt-2 text-sm text-muted-foreground">It may have been cancelled, or you’re not on the invite.</p>
          <Button className="mt-4" nativeButton={false} render={<Link to="/app/meetings" />}>
            Back to meetings
          </Button>
        </div>
      </div>
    )

  if (!m)
    return (
      <div className="mx-auto max-w-5xl space-y-4">
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-40" />
      </div>
    )

  const open = roomOpen(m, now)
  const over = m.status === 'ENDED' || (m.status === 'SCHEDULED' && Date.parse(m.end) + 60 * 60_000 < now)
  const going = m.attendees.filter((a) => a.response === 'ACCEPTED').length + 1

  return (
    <div className="mx-auto max-w-5xl">
      <Link to="/app/meetings" className="mb-3 inline-flex min-h-9 items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Meetings
      </Link>

      <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            {m.status === 'LIVE' && <span className="rounded-md bg-mint/15 px-2 py-0.5 text-2xs font-semibold text-mint">● Live now</span>}
            {m.urgent && !over && <span className="rounded-md bg-destructive/10 px-2 py-0.5 text-2xs font-semibold text-destructive">Urgent</span>}
            {m.status === 'ENDED' && <span className="rounded-md bg-muted px-2 py-0.5 text-2xs font-semibold text-muted-foreground">Ended</span>}
            {m.status === 'SCHEDULED' && !over && <span className="rounded-md bg-brand-soft px-2 py-0.5 text-2xs font-semibold text-brand-text">{Date.parse(m.start) <= now ? 'Room open' : `Starts ${untilText(m.start, now)}`}</span>}
          </div>
          <h1 className="font-heading text-2xl break-words md:text-3xl">{m.title}</h1>
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <CalendarClock className="size-4" aria-hidden /> {dayHeading(m.start, tz, new Date(now))} · {timeRange(m, tz)}
              {!m.allDay && ` · ${durationText(minutesLong(m))}`}
            </span>
            {m.location && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="size-4" aria-hidden /> {m.location}
              </span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {m.conversationId && (
            <Button variant="outline" nativeButton={false} render={<Link to={`/app/chat/${m.conversationId}`} />}>
              <MessageSquare /> Chat
            </Button>
          )}
          {m.isOrganizer && !over && (
            <Button variant="outline" onClick={() => setDraft(draftFromMeeting(m, tz))}>
              <Pencil /> Edit
            </Button>
          )}
          {m.isOrganizer && m.status === 'LIVE' && (
            <Button variant="outline" disabled={busy} onClick={end}>
              <PhoneOff /> End for everyone
            </Button>
          )}
          {open && (
            <Button nativeButton={false} render={<Link to={`/app/meetings/${m.id}/room`} />}>
              <Video /> Join room
            </Button>
          )}
        </div>
      </header>

      {!open && m.joinBlockedReason && !over && <p className="mb-4 rounded-xl bg-muted px-3 py-2 text-sm text-muted-foreground">{m.allDay ? m.joinBlockedReason : dayKey(m.joinOpensAt, tz) === dayKey(new Date(now).toISOString(), tz) ? `You can join from ${formatTime(m.joinOpensAt, tz)}.` : 'You can join 15 minutes before it starts.'}</p>}

      {!m.isOrganizer && !over && (
        <div className="panel mb-6 flex flex-wrap items-center gap-3 p-4">
          <p className="flex-1 basis-full text-sm sm:basis-auto">
            Are you going? <span className={cn('ml-1 rounded-md px-2 py-0.5 text-2xs font-semibold', RSVP_TONE[m.myResponse])}>{RSVP_LABEL[m.myResponse]}</span>
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant={m.myResponse === 'ACCEPTED' ? 'default' : 'outline'} disabled={busy} aria-pressed={m.myResponse === 'ACCEPTED'} onClick={() => rsvp('ACCEPTED')}>
              <Check /> Going
            </Button>
            <Button size="sm" variant={m.myResponse === 'DECLINED' ? 'default' : 'outline'} disabled={busy} aria-pressed={m.myResponse === 'DECLINED'} onClick={() => rsvp('DECLINED')}>
              <X /> Can’t make it
            </Button>
          </div>
        </div>
      )}

      {/* On a phone the two columns become one: agenda, who’s in, then the rest. */}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-4 max-lg:contents">
          <Agenda key={m.agenda ?? ''} m={m} onSaved={setM} />
          <section className="bento p-5 max-lg:order-2" aria-labelledby="ask-h">
            <h2 id="ask-h" className="mb-3 font-semibold">
              Ask Pimon
            </h2>
            <AskPimon meetingId={m.id} />
          </section>
          <MeetingDocuments meetingId={m.id} canAdd={m.status !== 'ENDED'} className="bento p-5 max-lg:order-2" />
          {m.notes && (
            <section className="bento p-5 max-lg:order-1">
              <h2 className="mb-2 font-semibold">Notes</h2>
              <p className="text-sm whitespace-pre-wrap">{m.notes}</p>
            </section>
          )}
        </div>
        <section className="bento p-5 max-lg:order-1" aria-labelledby="people-h">
          <h2 id="people-h" className="font-semibold">
            People
          </h2>
          <p className="mb-3 text-xs text-muted-foreground">
            {going} of {m.attendeeCount} going
          </p>
          <ul className="space-y-2.5">
            <li className="flex items-center gap-2.5">
              <PersonAvatar person={m.organizer} size="sm" presence />
              <span className="min-w-0 flex-1 truncate text-sm">
                {m.organizer.name}
                {m.organizer.userId === me?.user.id && ' (you)'}
              </span>
              <span className="rounded-md bg-brand-soft px-2 py-0.5 text-2xs font-semibold text-brand-text">Organiser</span>
            </li>
            {m.attendees.map((a) => (
              <li key={a.userId} className="flex items-center gap-2.5">
                <PersonAvatar person={a} size="sm" presence />
                <span className="min-w-0 flex-1 truncate text-sm">
                  {a.name}
                  {a.userId === me?.user.id && ' (you)'}
                </span>
                <span className={cn('rounded-md px-2 py-0.5 text-2xs font-semibold', RSVP_TONE[a.response])}>{RSVP_LABEL[a.response]}</span>
              </li>
            ))}
          </ul>
          <GuestList meeting={m} canInvite={m.isOrganizer && !over && !m.allDay} onChanged={() => void load()} />
        </section>
      </div>

      <EntryDialog
        draft={draft}
        timeZone={tz}
        onClose={() => setDraft(null)}
        onSaved={() => {
          setDraft(null)
          void api
            .get<{ meeting: Meeting }>(`/meetings/${encodeURIComponent(id)}`)
            .then(({ data }) => setM(data.meeting))
            .catch(() => navigate('/app/meetings')) // deleted
        }}
      />
    </div>
  )
}
