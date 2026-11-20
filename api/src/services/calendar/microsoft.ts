import { CalendarAuthError, CalendarUnavailableError, MAX_EVENTS, httpsUrl, type BusyInterval, type CalendarEvent, type CalendarProvider } from './types';

const GRAPH = 'https://graph.microsoft.com/v1.0';

interface GraphEvent {
  id: string;
  subject?: string;
  isAllDay?: boolean;
  isCancelled?: boolean;
  showAs?: string;
  start?: { dateTime?: string };
  end?: { dateTime?: string };
  location?: { displayName?: string };
  onlineMeeting?: { joinUrl?: string } | null;
  webLink?: string;
  responseStatus?: { response?: string };
}

const toEvent = (e: GraphEvent): CalendarEvent | null => {
  const reply = e.responseStatus?.response;
  if (e.isCancelled || reply === 'declined' || !e.start?.dateTime || !e.end?.dateTime) return null;
  const allDay = Boolean(e.isAllDay);
  return {
    id: e.id,
    title: e.subject?.trim() || '(No title)',
    allDay,
    // All-day events are floating dates: keep the date part as-is.
    start: allDay ? e.start.dateTime.slice(0, 10) : new Date(`${e.start.dateTime}Z`).toISOString(),
    end: allDay ? e.end.dateTime.slice(0, 10) : new Date(`${e.end.dateTime}Z`).toISOString(),
    location: e.location?.displayName?.trim() || null,
    joinUrl: httpsUrl(e.onlineMeeting?.joinUrl),
    webUrl: httpsUrl(e.webLink),
    tentative: reply === 'tentativelyAccepted' || reply === 'notResponded' || e.showAs === 'tentative',
  };
};

// Microsoft Graph getSchedule: https://learn.microsoft.com/graph/api/calendar-getschedule
// Times are requested and returned in UTC (Prefer header), so nothing depends on mailbox settings.
export const microsoftCalendar: CalendarProvider = {
  async getBusy(accessToken, email, from, to) {
    const utc = (d: Date) => ({ dateTime: d.toISOString().replace(/Z$/, ''), timeZone: 'UTC' });
    const response = await fetch('https://graph.microsoft.com/v1.0/me/calendar/getSchedule', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', Prefer: 'outlook.timezone="UTC"' },
      body: JSON.stringify({ schedules: [email], startTime: utc(from), endTime: utc(to), availabilityViewInterval: 15 }),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 401 || response.status === 403) throw new CalendarAuthError(`Microsoft refused calendar access (${response.status})`);
    if (!response.ok) throw new CalendarUnavailableError(`Microsoft Graph responded ${response.status}`);
    const data = (await response.json()) as {
      value?: { scheduleItems?: { status?: string; start: { dateTime: string }; end: { dateTime: string } }[]; error?: unknown }[];
    };
    const schedule = data.value?.[0];
    if (!schedule || schedule.error) throw new CalendarUnavailableError('Microsoft Graph did not return the schedule');
    return (schedule.scheduleItems ?? [])
      .filter((item) => item.status !== 'free' && item.status !== 'workingElsewhere')
      .map((item): BusyInterval => ({ start: new Date(`${item.start.dateTime}Z`), end: new Date(`${item.end.dateTime}Z`) }));
  },

  // calendarView expands recurring events: https://learn.microsoft.com/graph/api/user-list-calendarview
  async listEvents(accessToken, from, to) {
    const params = new URLSearchParams({
      startDateTime: from.toISOString(),
      endDateTime: to.toISOString(),
      $top: '100',
      $orderby: 'start/dateTime',
      $select: 'id,subject,isAllDay,isCancelled,showAs,start,end,location,onlineMeeting,webLink,responseStatus',
    });
    const events: CalendarEvent[] = [];
    let url: string | undefined = `${GRAPH}/me/calendarView?${params}`;
    while (url && events.length < MAX_EVENTS) {
      const response: Response = await fetch(url, {
        headers: { Authorization: `Bearer ${accessToken}`, Prefer: 'outlook.timezone="UTC"' },
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 401 || response.status === 403) throw new CalendarAuthError(`Microsoft refused calendar access (${response.status})`);
      if (!response.ok) throw new CalendarUnavailableError(`Microsoft Graph responded ${response.status}`);
      const data = (await response.json()) as { value?: GraphEvent[]; '@odata.nextLink'?: string };
      for (const item of data.value ?? []) {
        const event = toEvent(item);
        if (event) events.push(event);
      }
      // Only follow next links back to Graph itself (the token must never go anywhere else).
      const next = data['@odata.nextLink'];
      url = next && next.startsWith(`${GRAPH}/`) ? next : undefined;
    }
    return events.slice(0, MAX_EVENTS);
  },
};
