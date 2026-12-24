import { API_URL } from '@/lib/api'
import { formatTime, zonedParts } from '@/lib/zonedDate'
import type { EntryDraft } from '@/types/calendar'
import type { MeetingDetail, MeetingSummary, RsvpResponse } from '@/types/meeting'

// Small helpers shared by the Meetings pages. Times are shown in the person's Skedula timezone.

/** Mirrors the API's joinState (MeetingService): open from 15 min before until 60 min after the end. */
export const roomOpen = (m: Pick<MeetingSummary, 'status' | 'allDay' | 'joinOpensAt' | 'end'>, now = Date.now()) =>
  !m.allDay && (m.status === 'LIVE' || (m.status === 'SCHEDULED' && now >= Date.parse(m.joinOpensAt) && now <= Date.parse(m.end) + 60 * 60_000))

export const timeRange = (m: Pick<MeetingSummary, 'start' | 'end' | 'allDay'>, timeZone: string) =>
  m.allDay ? 'All day' : `${formatTime(m.start, timeZone)} – ${formatTime(m.end, timeZone)}`

export const minutesLong = (m: Pick<MeetingSummary, 'start' | 'end'>) => Math.round((Date.parse(m.end) - Date.parse(m.start)) / 60_000)

export const durationText = (mins: number) => {
  const h = Math.floor(mins / 60)
  const r = mins % 60
  return [h ? `${h} h` : '', r ? `${r} min` : ''].filter(Boolean).join(' ') || '0 min'
}

/** The day a meeting starts on, in this timezone (YYYY-MM-DD). */
export const dayKey = (iso: string, timeZone: string) => zonedParts(new Date(iso), timeZone).key

export const dayHeading = (iso: string, timeZone: string, now = new Date()) => {
  const key = dayKey(iso, timeZone)
  const today = zonedParts(now, timeZone).key
  const tomorrow = zonedParts(new Date(now.getTime() + 86_400_000), timeZone).key
  const yesterday = zonedParts(new Date(now.getTime() - 86_400_000), timeZone).key
  if (key === today) return 'Today'
  if (key === tomorrow) return 'Tomorrow'
  if (key === yesterday) return 'Yesterday'
  return new Intl.DateTimeFormat([], { timeZone, weekday: 'long', day: 'numeric', month: 'short' }).format(new Date(iso))
}

export const dateBlock = (iso: string, timeZone: string) => ({
  day: new Intl.DateTimeFormat([], { timeZone, day: '2-digit' }).format(new Date(iso)),
  weekday: new Intl.DateTimeFormat([], { timeZone, weekday: 'short' }).format(new Date(iso)).toUpperCase(),
})

/** "in 25 min", "in 2 h", "now". */
export const untilText = (iso: string, now = Date.now()) => {
  const mins = Math.round((Date.parse(iso) - now) / 60_000)
  if (mins <= 0) return 'now'
  if (mins < 60) return `in ${mins} min`
  if (mins < 24 * 60) return `in ${Math.round(mins / 60)} h`
  return `in ${Math.round(mins / (24 * 60))} days`
}

export const RSVP_LABEL: Record<RsvpResponse, string> = { ACCEPTED: 'Going', DECLINED: 'Not going', PENDING: 'No reply yet' }
export const RSVP_TONE: Record<RsvpResponse, string> = {
  ACCEPTED: 'bg-mint/15 text-mint',
  DECLINED: 'bg-muted text-muted-foreground',
  PENDING: 'bg-rose/15 text-rose-text',
}

const pad = (n: number) => String(n).padStart(2, '0')
const hhmm = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`

/** The calendar dialog's draft for changing this meeting (only the organiser can). */
export function draftFromMeeting(m: MeetingDetail, timeZone: string): EntryDraft {
  const a = zonedParts(new Date(m.start), timeZone)
  const b = zonedParts(new Date(m.end), timeZone)
  return {
    id: m.id,
    kind: 'MEETING',
    title: m.title,
    notes: m.notes ?? '',
    location: m.location ?? '',
    attendeeIds: m.attendees.map((x) => x.userId),
    urgent: m.urgent,
    allDay: m.allDay,
    date: a.key,
    endDate: a.key,
    start: hhmm(a.minutes),
    end: b.key === a.key ? hhmm(b.minutes) : '23:45',
  }
}

/** Download link for a meeting document (D44); the API re-checks access on every request. */
export const documentUrl = (meetingId: string, documentId: string) =>
  `${API_URL}/app/meetings/${encodeURIComponent(meetingId)}/documents/${encodeURIComponent(documentId)}/file`
