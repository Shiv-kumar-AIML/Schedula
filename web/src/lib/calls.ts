import api from '@/lib/api'
import { addDays, zonedParts } from '@/lib/zonedDate'
import type { PersonCheck, TimeCheck } from '@/types/calendar'

// Calls (docs/07 "Calls", D46): a meeting that starts now, from a chat. The room is the same as
// any meeting's; opening it with ?join=now goes straight in, microphone on and camera off.

export interface CallResult {
  meetingId: string
  title: string
  conversationId: string | null
  created: boolean
  ringing: { userId: string; name: string }[]
  notRung: PersonCheck[]
}

export const roomNow = (meetingId: string) => `/app/meetings/${encodeURIComponent(meetingId)}/room?join=now`

/** Starts a call in this chat, or joins the one already going. */
export const callChat = async (conversationId: string, options: { urgent?: boolean } = {}): Promise<CallResult> => {
  const { data } = await api.post<{ call: CallResult }>(`/chat/conversations/${encodeURIComponent(conversationId)}/call`, { urgent: !!options.urgent })
  return data.call
}

/** Who's free for the next half hour. */
export const whoIsFreeNow = async (attendeeIds: string[], timeZone: string): Promise<PersonCheck[]> => {
  const now = zonedParts(new Date(), timeZone)
  const later = zonedParts(new Date(Date.now() + 30 * 60_000), timeZone)
  const { data } = await api.post<TimeCheck>('/calendar/conflicts', {
    date: now.key,
    start: hhmm(now.minutes),
    // The API takes one day at a time: just before midnight, check up to midnight.
    end: later.key === now.key ? hhmm(later.minutes) : '23:59',
    attendeeIds,
  })
  return data.people.filter((p) => !p.isYou)
}

const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`

export const isConflict = (p: PersonCheck) => p.state === 'busy' || p.state === 'away'

/** "Busy 3:00 – 3:30 PM", "On leave", … in the viewer's timezone. */
export const stateText = (p: PersonCheck, timeZone: string) => {
  if (p.state === 'away') return p.awayReason === 'holiday' ? 'Holiday' : 'On leave'
  if (p.state === 'outside_hours') return 'Outside working hours'
  if (p.state === 'free') return 'Free'
  const time = new Intl.DateTimeFormat([], { timeZone, hour: 'numeric', minute: '2-digit' })
  const [first, ...more] = p.busy
  return first ? `Busy ${time.formatRange(new Date(first.start), new Date(first.end))}${more.length ? ` +${more.length}` : ''}` : 'Busy'
}

/** "Today 4:00 PM", "Tomorrow 10:30 AM", "Mon 28 Dec 11:00 AM". */
export const suggestionText = (iso: string, timeZone: string) => {
  const today = zonedParts(new Date(), timeZone).key
  const day = zonedParts(new Date(iso), timeZone).key
  const time = new Intl.DateTimeFormat([], { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
  if (day === today) return `Today ${time}`
  if (day === addDays(today, 1)) return `Tomorrow ${time}`
  return `${new Intl.DateTimeFormat([], { timeZone, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso))}, ${time}`
}
