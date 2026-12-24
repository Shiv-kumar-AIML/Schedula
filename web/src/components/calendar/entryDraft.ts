import { addDays, toMinutes, zonedParts } from '@/lib/zonedDate'
import type { CalendarEvent, EntryDraft } from '@/types/calendar'

// Helpers for the add/edit dialog, kept out of component files (fast refresh), and the window
// event the realtime connection fires when a colleague changes a meeting you're on (kept tiny
// so ChatRealtime, in the main bundle, doesn't pull the calendar in).

export const CALENDAR_CHANGED_EVENT = 'skedula:calendar-changed'

const pad = (n: number) => String(n).padStart(2, '0')
const hhmm = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`

/** A fresh draft: today (or the given day), from the next half hour, one hour long. */
export function newDraft(timeZone: string, prefill: Partial<EntryDraft> = {}): EntryDraft {
  const now = zonedParts(new Date(), timeZone)
  const date = prefill.date ?? now.key
  const nextHalf = Math.min(Math.ceil((now.minutes + 1) / 30) * 30, 22 * 60)
  const start = prefill.start ?? (date === now.key ? hhmm(nextHalf) : '10:00')
  const end = prefill.end ?? hhmm(Math.min(toMinutes(start) + 60, 23 * 60 + 45))
  return { kind: 'MEETING', title: '', notes: '', location: '', allDay: false, endDate: date, attendeeIds: [], urgent: false, ...prefill, date, start, end }
}

/** The draft for changing an entry you added. */
export function draftFrom(event: CalendarEvent, timeZone: string): EntryDraft {
  const s = event.skedula!
  const base = { id: s.id, kind: s.kind, title: event.title, notes: s.notes ?? '', location: event.location ?? '', attendeeIds: s.attendees.map((a) => a.userId), urgent: !!s.urgent }
  if (event.allDay) return { ...base, allDay: true, date: event.start, endDate: addDays(event.end, -1), start: '10:00', end: '11:00' }
  const a = zonedParts(new Date(event.start), timeZone)
  const b = zonedParts(new Date(event.end), timeZone)
  return { ...base, allDay: false, date: a.key, endDate: a.key, start: hhmm(a.minutes), end: b.key === a.key ? hhmm(b.minutes) : '23:45' }
}
