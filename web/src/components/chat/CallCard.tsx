import { useState } from 'react'
import { Link, useMatch, useNavigate } from 'react-router-dom'
import { CalendarDays, Phone, PhoneMissed, PhoneOff, Video } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { callChat, roomNow } from '@/lib/calls'
import { firstName, timeOfDay } from '@/lib/chatFormat'
import { dayHeading, durationText, timeRange } from '@/lib/meetingFormat'
import { apiErrorMessage, cn } from '@/lib/utils'
import type { ChatCall, ChatMessage } from '@/types/chat'
import { Button } from '@/components/ui/button'

// A call or a planned meeting in the chat it came from (D46). The card follows the meeting: the
// API pushes the message again when the call starts, someone joins, or it ends.

const JOIN_EARLY_MS = 15 * 60_000
const JOIN_LATE_MS = 60 * 60_000

const lasted = (c: ChatCall) => (c.startedAt && c.endedAt ? durationText(Math.max(1, Math.round((Date.parse(c.endedAt) - Date.parse(c.startedAt)) / 60_000))) : null)

export default function CallCard({ message, mine }: { message: ChatMessage; mine: boolean }) {
  const { me } = useAuth()
  const navigate = useNavigate()
  const room = useMatch('/app/meetings/:id/room')
  const [busy, setBusy] = useState(false)
  const call = message.call
  const tz = me?.user.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone
  const who = mine ? 'You' : firstName(message.author.name)

  if (!call)
    return (
      <div className="flex items-center gap-2 rounded-2xl border border-dashed border-edge px-4 py-3 text-sm text-muted-foreground">
        <CalendarDays className="size-4" /> This meeting was cancelled
      </div>
    )

  const invited = !!me && call.peopleIds.includes(me.user.id)
  const now = Date.now()
  const over = call.status === 'ENDED' || (call.status !== 'LIVE' && now > Date.parse(call.end) + JOIN_LATE_MS)
  const live = call.status === 'LIVE'
  const roomOpen = !over && !call.allDay && (live || now >= Date.parse(call.start) - JOIN_EARLY_MS)

  // A call: going back in, or starting it again, is the same request. It adds you if you're new here.
  const ring = async () => {
    if (!over && invited) return navigate(roomNow(call.id))
    setBusy(true)
    try {
      navigate(roomNow((await callChat(message.conversationId)).meetingId))
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Couldn’t start the call.'))
    } finally {
      setBusy(false)
    }
  }

  const missed = call.instant && over && !call.answered
  const Icon = !call.instant ? CalendarDays : missed ? PhoneMissed : over ? PhoneOff : Phone
  const title = !call.instant ? call.title : over ? (missed ? `${who} called` : 'Call ended') : live ? 'Call in progress' : `${who} ${mine ? 'are' : 'is'} calling`
  const detail = !call.instant
    ? `${dayHeading(call.start, tz)} · ${timeRange(call, tz)}`
    : over
      ? missed
        ? `No answer · ${timeOfDay(call.start)}`
        : `${lasted(call) ?? 'Short call'} · ${timeOfDay(call.start)}`
      : `${call.title} · started ${timeOfDay(call.start)}`

  return (
    <section
      aria-label={call.instant ? 'Call' : 'Meeting'}
      data-call-status={call.status}
      className={cn('bento flex w-[26rem] max-w-full flex-wrap items-center gap-x-3 gap-y-2.5 px-4 py-3', !over && call.instant && 'border-mint/40')}
    >
      <span
        className={cn(
          'flex size-10 shrink-0 items-center justify-center rounded-full',
          missed ? 'bg-destructive/10 text-destructive' : over ? 'bg-muted text-muted-foreground' : call.instant ? 'bg-mint/15 text-mint' : 'bg-brand-soft text-brand-text',
        )}
      >
        <Icon className="size-5" />
      </span>
      <div className="min-w-0 flex-1 basis-40">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <span className="truncate">{title}</span>
          {call.urgent && !over && <span className="shrink-0 rounded-full bg-destructive/10 px-2 py-0.5 text-2xs font-semibold text-destructive">Urgent</span>}
        </p>
        <p className="text-xs text-muted-foreground">{detail}</p>
      </div>
      {room?.params.id === call.id ? null : call.instant ? (
        <Button size="sm" variant={over ? 'outline' : 'default'} disabled={busy} onClick={ring}>
          {over ? <Phone /> : <Video />} {over ? 'Call again' : 'Join'}
        </Button>
      ) : invited && roomOpen ? (
        <Button size="sm" nativeButton={false} render={<Link to={`/app/meetings/${call.id}/room`} />}>
          <Video /> Join
        </Button>
      ) : invited ? (
        <Button size="sm" variant="outline" nativeButton={false} render={<Link to={`/app/meetings/${call.id}`} />}>
          Open
        </Button>
      ) : null}
    </section>
  )
}
