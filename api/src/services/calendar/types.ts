// One interface, one implementation per provider (docs/03_ARCHITECTURE.md "Calendar adapters").
// Scheduling code never knows which provider it is talking to.

export interface BusyInterval {
  start: Date;
  end: Date;
}

/**
 * One event on the person's OWN primary calendar, for their own calendar view. Never shown to
 * colleagues (they only get busy times). Timed events: `start`/`end` are UTC ISO strings. All-day
 * events: `start`/`end` are "YYYY-MM-DD" and `end` is exclusive (the day after the last day).
 */
export interface CalendarEvent {
  id: string;
  title: string;
  allDay: boolean;
  start: string;
  end: string;
  location: string | null;
  /** Video call link (Meet, Teams…). https only. */
  joinUrl: string | null;
  /** The event in Google Calendar / Outlook. https only. */
  webUrl: string | null;
  /** Not accepted yet (tentative or no reply). Declined and cancelled events are left out. */
  tentative: boolean;
}

export interface CalendarProvider {
  /** Busy times on the account's primary calendar. Only times — never titles or attendees. */
  getBusy(accessToken: string, accountEmail: string, from: Date, to: Date): Promise<BusyInterval[]>;
  /** The account owner's own events between two instants (recurring ones expanded), oldest first. */
  listEvents(accessToken: string, from: Date, to: Date): Promise<CalendarEvent[]>;
}

/** At most this many events per request (a busy month fits easily). */
export const MAX_EVENTS = 500;

/** Links from a provider are shown as links, so only https ones are kept. */
export const httpsUrl = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  try {
    return new URL(value).protocol === 'https:' ? value : null;
  } catch {
    return null;
  }
};

/** The provider said the token is bad (revoked access, wrong scopes). The person must reconnect. */
export class CalendarAuthError extends Error {}

/** Any other provider failure (network, 5xx, rate limit). Try again later. */
export class CalendarUnavailableError extends Error {}
