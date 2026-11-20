import { CalendarDays, CalendarRange, CircleHelp, Lock, MapPin, Video, type LucideIcon } from 'lucide-react'
import type { CalendarEvent } from '@/types/calendar'
import { addDays, formatDay, formatTime, zonedParts } from '@/lib/zonedDate'

// One label, colour and icon per kind of entry, used by the grid chips, the side lists, the
// filters, the hover card and the details dialog alike — so a kind always looks the same.
// Kinds come only from what the provider really says (a video link, a place, all-day), never
// guessed from the title. Colours are design tokens, so both themes work.
export type EventKind = 'CALL' | 'IN_PERSON' | 'MEETING' | 'ALL_DAY' | 'BUSY'

export interface KindMeta {
  label: string
  icon: LucideIcon
  /** Chip: tinted background + coloured left edge. */
  chip: string
  /** Label/icon text colour. */
  text: string
  /** Small icon tile in lists and filters. */
  tile: string
  /** The coloured strip on top of the hover card. */
  top: string
}

export const KIND_META: Record<EventKind, KindMeta> = {
  CALL: { label: 'Video call', icon: Video, chip: 'bg-brand/12 border-l-brand', text: 'text-brand-text', tile: 'bg-brand/15 text-brand-text', top: 'border-t-brand' },
  IN_PERSON: { label: 'In person', icon: MapPin, chip: 'bg-rose/15 border-l-rose', text: 'text-wood-text', tile: 'bg-rose/18 text-wood-text', top: 'border-t-rose' },
  MEETING: { label: 'Meeting', icon: CalendarDays, chip: 'bg-mint/12 border-l-mint', text: 'text-mint', tile: 'bg-mint/15 text-mint', top: 'border-t-mint' },
  BUSY: { label: 'Busy', icon: Lock, chip: 'bg-foreground/[0.07] border-l-foreground/70', text: 'text-foreground', tile: 'bg-foreground/10 text-foreground', top: 'border-t-foreground/70' },
  ALL_DAY: { label: 'All day', icon: CalendarRange, chip: 'bg-muted border-l-muted-foreground', text: 'text-muted-foreground', tile: 'bg-muted text-muted-foreground', top: 'border-t-muted-foreground' },
}

export const kindOf = (e: CalendarEvent): EventKind => (e.skedula?.kind === 'BUSY' ? 'BUSY' : e.allDay ? 'ALL_DAY' : e.joinUrl ? 'CALL' : e.location ? 'IN_PERSON' : 'MEETING')

export type CalendarFilter = 'ALL' | EventKind | 'NEEDS_REPLY'

export const FILTERS: { key: CalendarFilter; label: string; icon: LucideIcon; tile: string }[] = [
  { key: 'ALL', label: 'All events', icon: CalendarDays, tile: 'bg-brand/15 text-brand-text' },
  { key: 'CALL', label: 'Video calls', icon: KIND_META.CALL.icon, tile: KIND_META.CALL.tile },
  { key: 'IN_PERSON', label: 'In person', icon: KIND_META.IN_PERSON.icon, tile: KIND_META.IN_PERSON.tile },
  { key: 'MEETING', label: 'Other meetings', icon: KIND_META.MEETING.icon, tile: KIND_META.MEETING.tile },
  { key: 'BUSY', label: 'Busy time', icon: KIND_META.BUSY.icon, tile: KIND_META.BUSY.tile },
  { key: 'ALL_DAY', label: 'All-day', icon: KIND_META.ALL_DAY.icon, tile: KIND_META.ALL_DAY.tile },
  { key: 'NEEDS_REPLY', label: 'Needs your reply', icon: CircleHelp, tile: 'bg-rose/18 text-wood-text' },
]

export const matchesFilter = (e: CalendarEvent, filter: CalendarFilter) =>
  filter === 'ALL' ? true : filter === 'NEEDS_REPLY' ? e.tentative : kindOf(e) === filter

/** "Mon 23 Nov, 11:00 AM – 11:45 AM" / "Wed 25 Nov · all day", in the person's timezone. */
export function whenText(event: CalendarEvent, timeZone: string) {
  const dayFmt: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }
  if (event.allDay) {
    const last = event.end > event.start ? addDays(event.end, -1) : event.start
    const first = formatDay(event.start, dayFmt)
    return last === event.start ? `${first} · all day` : `${first} – ${formatDay(last, dayFmt)} · all day`
  }
  const s = zonedParts(new Date(event.start), timeZone)
  const e = zonedParts(new Date(event.end), timeZone)
  const endsLater = e.key !== s.key && !(e.minutes === 0 && addDays(s.key, 1) === e.key)
  return `${formatDay(s.key, dayFmt)}, ${formatTime(event.start, timeZone)} – ${endsLater ? `${formatDay(e.key, dayFmt)}, ` : ''}${formatTime(event.end, timeZone)}`
}

/** "11:00 AM – 11:45 AM" or "All day" — the time line of a chip. */
export const timeText = (event: CalendarEvent, timeZone: string) => (event.allDay ? 'All day' : `${formatTime(event.start, timeZone)} – ${formatTime(event.end, timeZone)}`)

export const PROVIDER_NAME = { GOOGLE: 'Google Calendar', MICROSOFT: 'Outlook' } as const

/** "Skedula" for entries added here, else the connected provider's name. */
export const sourceName = (e: CalendarEvent, provider: 'GOOGLE' | 'MICROSOFT' | null) => (e.source === 'SKEDULA' ? 'Skedula' : provider ? PROVIDER_NAME[provider] : null)
