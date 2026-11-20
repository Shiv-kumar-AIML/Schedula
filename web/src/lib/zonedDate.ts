// Calendar dates in ONE chosen timezone (the person's Skedula timezone, not the browser's).
// Days are "YYYY-MM-DD" keys; day arithmetic is done on UTC noon, which no timezone can shift.
import type { CalendarEvent } from '@/types/calendar'

const formatters = new Map<string, Intl.DateTimeFormat>()
const partsFormatter = (timeZone: string) => {
  let f = formatters.get(timeZone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    formatters.set(timeZone, f)
  }
  return f
}

/** The day key and minutes since local midnight of an instant, in `timeZone`. */
export function zonedParts(instant: Date, timeZone: string): { key: string; minutes: number } {
  const p: Record<string, string> = {}
  for (const part of partsFormatter(timeZone).formatToParts(instant)) p[part.type] = part.value
  return { key: `${p.year}-${p.month}-${p.day}`, minutes: (Number(p.hour) % 24) * 60 + Number(p.minute) }
}

export const todayIn = (timeZone: string) => zonedParts(new Date(), timeZone).key

const noon = (key: string) => new Date(`${key}T12:00:00Z`)

export const addDays = (key: string, days: number) => {
  const d = noon(key)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export const addMonths = (key: string, months: number) => {
  const d = noon(`${key.slice(0, 8)}01`)
  d.setUTCMonth(d.getUTCMonth() + months)
  return d.toISOString().slice(0, 10)
}

/** 0 = Sunday … 6 = Saturday. */
export const weekdayOf = (key: string) => noon(key).getUTCDay()

/** Weeks start on Monday. */
export const startOfWeek = (key: string) => addDays(key, -((weekdayOf(key) + 6) % 7))

export const daysFrom = (start: string, count: number) => Array.from({ length: count }, (_, i) => addDays(start, i))

/** The 6-week grid (Monday first) that shows the month of `key`. */
export const monthGrid = (key: string) => daysFrom(startOfWeek(`${key.slice(0, 8)}01`), 42)

/** Format a day key with Intl options (no timezone shifts: the key is already local). */
export const formatDay = (key: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat([], { ...options, timeZone: 'UTC' }).format(noon(key))

export const formatTime = (iso: string, timeZone: string) => new Intl.DateTimeFormat([], { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(iso))

/** Minutes since midnight → "9 AM" style hour label. */
export const hourLabel = (hour: number) => new Intl.DateTimeFormat([], { timeZone: 'UTC', hour: 'numeric' }).format(new Date(Date.UTC(2000, 0, 1, hour)))

export const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))

/** One timed event's piece inside one day (an event past midnight is split per day). */
export interface Segment {
  event: CalendarEvent
  day: string
  startMin: number
  endMin: number
}

/** Timed events split into per-day pieces, keyed by day. All-day events are skipped. */
export function segmentsByDay(events: CalendarEvent[], timeZone: string): Map<string, Segment[]> {
  const out = new Map<string, Segment[]>()
  for (const event of events) {
    if (event.allDay) continue
    const s = zonedParts(new Date(event.start), timeZone)
    let e = zonedParts(new Date(event.end), timeZone)
    if (e.minutes === 0 && e.key > s.key) e = { key: addDays(e.key, -1), minutes: 1440 } // ends at midnight
    if (e.key < s.key || (e.key === s.key && e.minutes < s.minutes)) e = s
    for (let day = s.key; day <= e.key; day = addDays(day, 1)) {
      const seg: Segment = { event, day, startMin: day === s.key ? s.minutes : 0, endMin: day === e.key ? e.minutes : 1440 }
      out.set(day, [...(out.get(day) ?? []), seg])
    }
  }
  return out
}

/** All-day events listed on every day they cover (their end date is exclusive). */
export function allDayByDay(events: CalendarEvent[]): Map<string, CalendarEvent[]> {
  const out = new Map<string, CalendarEvent[]>()
  for (const event of events) {
    if (!event.allDay) continue
    const last = event.end > event.start ? addDays(event.end, -1) : event.start
    for (let day = event.start; day <= last; day = addDays(day, 1)) out.set(day, [...(out.get(day) ?? []), event])
  }
  return out
}

/** Side-by-side columns for overlapping events in one day. */
export function layoutDay(segments: Segment[]): { seg: Segment; col: number; cols: number }[] {
  const sorted = [...segments].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin)
  const placed: { seg: Segment; col: number; cols: number }[] = []
  let cluster: { seg: Segment; col: number; cols: number }[] = []
  let columnEnds: number[] = []
  let clusterEnd = -1
  const close = () => {
    for (const item of cluster) item.cols = columnEnds.length
    placed.push(...cluster)
    cluster = []
    columnEnds = []
  }
  for (const seg of sorted) {
    if (seg.startMin >= clusterEnd) close()
    const end = Math.max(seg.endMin, seg.startMin + 20) // tiny events still take visible space
    let col = columnEnds.findIndex((e) => e <= seg.startMin)
    if (col === -1) col = columnEnds.push(end) - 1
    else columnEnds[col] = end
    cluster.push({ seg, col, cols: 1 })
    clusterEnd = Math.max(clusterEnd, end)
  }
  close()
  return placed
}
