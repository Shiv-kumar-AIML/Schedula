import { CalendarAuthError, CalendarUnavailableError, MAX_EVENTS, httpsUrl, type BusyInterval, type CalendarEvent, type CalendarProvider } from './types';

interface GoogleEvent {
  id: string;
  status?: string;
  summary?: string;
  eventType?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  location?: string;
  hangoutLink?: string;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
  htmlLink?: string;
  attendees?: { self?: boolean; responseStatus?: string }[];
}

const toEvent = (e: GoogleEvent): CalendarEvent | null => {
  if (e.status === 'cancelled' || e.eventType === 'workingLocation') return null;
  const mine = e.attendees?.find((a) => a.self)?.responseStatus;
  if (mine === 'declined') return null;
  const allDay = Boolean(e.start?.date);
  const start = allDay ? e.start?.date : e.start?.dateTime;
  const end = allDay ? e.end?.date : e.end?.dateTime;
  if (!start || !end) return null;
  return {
    id: e.id,
    title: e.summary?.trim() || '(No title)',
    allDay,
    start: allDay ? start : new Date(start).toISOString(),
    end: allDay ? end : new Date(end).toISOString(),
    location: e.location?.trim() || null,
    joinUrl: httpsUrl(e.hangoutLink) ?? httpsUrl(e.conferenceData?.entryPoints?.find((p) => p.entryPointType === 'video')?.uri),
    webUrl: httpsUrl(e.htmlLink),
    tentative: mine === 'tentative' || mine === 'needsAction',
  };
};

// Google Calendar freeBusy: https://developers.google.com/calendar/api/v3/reference/freebusy/query
// Needs the calendar.freebusy scope (asked for at sign-in, see oauth/providers.ts).
export const googleCalendar: CalendarProvider = {
  async getBusy(accessToken, _email, from, to) {
    const response = await fetch('https://www.googleapis.com/calendar/v3/freeBusy', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeMin: from.toISOString(), timeMax: to.toISOString(), items: [{ id: 'primary' }] }),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 401 || response.status === 403) throw new CalendarAuthError(`Google refused calendar access (${response.status})`);
    if (!response.ok) throw new CalendarUnavailableError(`Google Calendar responded ${response.status}`);
    const data = (await response.json()) as { calendars?: Record<string, { busy?: { start: string; end: string }[]; errors?: unknown[] }> };
    const primary = data.calendars?.primary;
    if (!primary || primary.errors?.length) throw new CalendarUnavailableError('Google Calendar did not return the primary calendar');
    return (primary.busy ?? []).map((b): BusyInterval => ({ start: new Date(b.start), end: new Date(b.end) }));
  },

  // events.list: https://developers.google.com/calendar/api/v3/reference/events/list
  // Needs the calendar.events scope (asked for at sign-in).
  async listEvents(accessToken, from, to) {
    const events: CalendarEvent[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        timeMin: from.toISOString(),
        timeMax: to.toISOString(),
        singleEvents: 'true',
        orderBy: 'startTime',
        maxResults: '250',
        ...(pageToken ? { pageToken } : {}),
      });
      const response = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${params}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 401 || response.status === 403) throw new CalendarAuthError(`Google refused calendar access (${response.status})`);
      if (!response.ok) throw new CalendarUnavailableError(`Google Calendar responded ${response.status}`);
      const data = (await response.json()) as { items?: GoogleEvent[]; nextPageToken?: string };
      for (const item of data.items ?? []) {
        const event = toEvent(item);
        if (event) events.push(event);
      }
      pageToken = data.nextPageToken;
    } while (pageToken && events.length < MAX_EVENTS);
    return events.slice(0, MAX_EVENTS);
  },
};
