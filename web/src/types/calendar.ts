// Calendar API shapes (api/src/routes/app/calendar.ts). Times are UTC ISO strings.

export type CalendarStatus = 'connected' | 'not_connected' | 'reconnect' | 'unavailable'

export interface WorkingHours {
  days: number[] // 0 = Sunday … 6 = Saturday
  start: string // "HH:MM"
  end: string
}

export interface MyCalendar {
  calendar: { status: CalendarStatus; provider: 'GOOGLE' | 'MICROSOFT' | null; email: string | null }
  workingHours: WorkingHours
  timeZone: string
}

export interface Busy {
  start: string
  end: string
}

export interface PersonAvailability {
  userId: string
  name: string
  timeZone: string
  workingHours: WorkingHours
  status: CalendarStatus
  busy: Busy[] | null
}

export interface Slot {
  start: string
  end: string
  reason: string
  backToBack: string[]
}

export interface SlotsResult {
  timeZone: string
  range: { start: string; end: string }
  slots: Slot[]
  unknown: { userId: string; name: string; status: CalendarStatus }[]
  closest: { start: string; end: string; busy: string[] } | null
}

/**
 * One event on YOUR calendar (GET /calendar/events). Timed: UTC ISO times. All-day: "YYYY-MM-DD"
 * with an exclusive end. Only ever your own — colleagues only get busy times.
 */
export interface CalendarEvent {
  id: string
  title: string
  allDay: boolean
  start: string
  end: string
  location: string | null
  joinUrl: string | null
  webUrl: string | null
  tentative: boolean
  /** Where it lives: the person's Google/Outlook calendar, or Skedula's own (added here). */
  source?: 'GOOGLE' | 'MICROSOFT' | 'SKEDULA'
  /** Only for entries added in Skedula. */
  skedula?: SkedulaDetails
}

export type SkedulaEntryKind = 'MEETING' | 'BUSY'

export interface SkedulaDetails {
  id: string
  kind: SkedulaEntryKind
  notes: string | null
  urgent?: boolean
  /** You added it (only then can you change or remove it). */
  canEdit: boolean
  organizer: { userId: string; name: string }
  attendees: { userId: string; name: string }[]
}

/** What the add/edit dialog starts from. Times are "HH:MM" in your timezone. */
export interface EntryDraft {
  id?: string
  kind: SkedulaEntryKind
  title: string
  notes: string
  location: string
  allDay: boolean
  date: string
  endDate: string
  start: string
  end: string
  attendeeIds: string[]
  urgent: boolean
  /** The chat this is planned from: its card appears there. */
  chatConversationId?: string
}

/** How one person stands at a time (POST /calendar/conflicts, D45). Times only, never what for. */
export interface PersonCheck {
  userId: string
  name: string
  isYou: boolean
  /** busy and away are conflicts; outside_hours is only a heads-up. */
  state: 'free' | 'busy' | 'away' | 'outside_hours'
  busy: Busy[]
  awayReason: 'leave' | 'holiday' | null
  timeZone: string
  /** false: only what's on Skedula was checked (no Google/Outlook connected, or it didn't answer). */
  calendarKnown: boolean
}

export interface TimeSuggestion {
  start: string
  end: string
  reason: string
}

export interface TimeCheck {
  timeZone: string
  people: PersonCheck[]
  suggestions: TimeSuggestion[]
}

export interface EventsResult {
  status: CalendarStatus
  provider: 'GOOGLE' | 'MICROSOFT' | null
  timeZone: string
  range: { start: string; end: string }
  events: CalendarEvent[]
}
