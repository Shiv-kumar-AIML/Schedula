import request from 'supertest';
import { prismaMock, resetPrismaMock, activeMembership, sessionHeaders, ORG_ID, USER_ID, OTHER_USER_ID } from '../prismaMock';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));

import app from '../../src/index';
import { encryptSecret } from '../../src/utils/secretEncryption';

const fetchMock = jest.fn();
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const member = (id: string, first: string, timezone = 'Asia/Kolkata') => ({ user: { id, firstName: first, lastName: '', email: `${first.toLowerCase()}@co.test`, timezone } });

const googleAccount = (userId: string, overrides: Record<string, unknown> = {}) => ({
  id: `acc-${userId}`,
  userId,
  provider: 'GOOGLE',
  providerAccountId: `g-${userId}`,
  email: 'x@co.test',
  scopes: ['https://www.googleapis.com/auth/calendar.freebusy'],
  accessTokenEnc: encryptSecret('access-token'),
  refreshTokenEnc: encryptSecret('refresh-token'),
  expiresAt: new Date(Date.now() + 3600_000),
  status: 'active',
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

// The people in the workspace, as peopleIn() reads them.
const workspace = (people: ReturnType<typeof member>[]) => {
  prismaMock.organizationMembership.findMany.mockImplementation(async (args: { where: { userId?: { in: string[] } } }) =>
    people.filter((p) => !args.where.userId || args.where.userId.in.includes(p.user.id)),
  );
  prismaMock.organization.findUnique.mockResolvedValue({ timezone: 'UTC' });
  prismaMock.userPreference.findMany.mockResolvedValue([]);
};

beforeAll(() => {
  global.fetch = fetchMock as unknown as typeof fetch;
});

beforeEach(() => {
  resetPrismaMock();
  fetchMock.mockReset();
  prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership('MEMBER'));
  prismaMock.calendarEntry.findMany.mockResolvedValue([]); // nothing on Skedula's own calendar
});

describe('working hours', () => {
  it('refuses a working day shorter than an hour and bad times', async () => {
    for (const body of [{ days: [1], start: '09:00', end: '09:30' }, { days: [1], start: '9am', end: '18:00' }, { days: [], start: '09:00', end: '18:00' }]) {
      const res = await request(app).put('/api/app/calendar/working-hours').set(sessionHeaders()).send(body);
      expect(res.status).toBe(400);
    }
  });

  it('saves them for this workspace only', async () => {
    workspace([member(USER_ID, 'Olivia')]);
    prismaMock.userPreference.upsert.mockResolvedValue({});
    const res = await request(app).put('/api/app/calendar/working-hours').set(sessionHeaders()).send({ days: [5, 1, 1], start: '10:00', end: '19:00' });
    expect(res.status).toBe(200);
    const call = prismaMock.userPreference.upsert.mock.calls[0][0];
    expect(call.where.organizationId_userId).toEqual({ organizationId: ORG_ID, userId: USER_ID });
    expect(call.create.workDays).toEqual([1, 5]);
  });
});

describe('availability', () => {
  it('refuses people outside the workspace and long ranges', async () => {
    workspace([member(USER_ID, 'Olivia')]);
    let res = await request(app).post('/api/app/calendar/availability').set(sessionHeaders()).send({ userIds: [OTHER_USER_ID], from: '2026-11-20', to: '2026-11-20' });
    expect(res.status).toBe(400);
    res = await request(app).post('/api/app/calendar/availability').set(sessionHeaders()).send({ userIds: [USER_ID], from: '2026-11-01', to: '2026-11-30' });
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reads busy times from Google and reports people without a calendar as unknown', async () => {
    workspace([member(USER_ID, 'Olivia'), member(OTHER_USER_ID, 'Raj')]);
    prismaMock.connectedAccount.findMany.mockResolvedValue([googleAccount(USER_ID)]);
    fetchMock.mockResolvedValueOnce(json(200, { calendars: { primary: { busy: [{ start: '2026-11-20T05:00:00Z', end: '2026-11-20T06:00:00Z' }] } } }));
    const res = await request(app).post('/api/app/calendar/availability').set(sessionHeaders()).send({ userIds: [USER_ID, OTHER_USER_ID], from: '2026-11-20', to: '2026-11-20' });
    expect(res.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://www.googleapis.com/calendar/v3/freeBusy');
    expect(init.headers.Authorization).toBe('Bearer access-token');
    // Local Kolkata day → UTC
    expect(JSON.parse(init.body).timeMin).toBe('2026-11-19T18:30:00.000Z');
    const olivia = res.body.people.find((p: { userId: string }) => p.userId === USER_ID);
    const raj = res.body.people.find((p: { userId: string }) => p.userId === OTHER_USER_ID);
    expect(olivia).toMatchObject({ status: 'connected', busy: [{ start: '2026-11-20T05:00:00.000Z', end: '2026-11-20T06:00:00.000Z' }] });
    expect(raj).toMatchObject({ status: 'not_connected', busy: null });
  });

  it('refreshes an expired token first and saves it encrypted', async () => {
    workspace([member(USER_ID, 'Olivia')]);
    const expired = googleAccount(USER_ID, { expiresAt: new Date(Date.now() - 1000) });
    prismaMock.connectedAccount.findMany.mockResolvedValue([expired]);
    prismaMock.connectedAccount.findUnique.mockResolvedValue(expired); // re-read under the refresh lock
    prismaMock.connectedAccount.update.mockResolvedValue({});
    fetchMock
      .mockResolvedValueOnce(json(200, { access_token: 'fresh-token', expires_in: 3600 }))
      .mockResolvedValueOnce(json(200, { calendars: { primary: { busy: [] } } }));
    const res = await request(app).post('/api/app/calendar/availability').set(sessionHeaders()).send({ userIds: [USER_ID], from: '2026-11-20', to: '2026-11-20' });
    expect(res.body.people[0].status).toBe('connected');
    expect(fetchMock.mock.calls[0][0]).toBe('https://oauth2.googleapis.com/token');
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer fresh-token');
    const saved = prismaMock.connectedAccount.update.mock.calls[0][0].data;
    expect(saved.accessTokenEnc).not.toContain('fresh-token');
  });

  it('a refused refresh marks the account for reconnecting', async () => {
    workspace([member(USER_ID, 'Olivia')]);
    const expired = googleAccount(USER_ID, { expiresAt: new Date(Date.now() - 1000) });
    prismaMock.connectedAccount.findMany.mockResolvedValue([expired]);
    prismaMock.connectedAccount.findUnique.mockResolvedValue(expired); // re-read under the refresh lock
    prismaMock.connectedAccount.update.mockResolvedValue({});
    fetchMock.mockResolvedValueOnce(json(400, { error: 'invalid_grant' }));
    const res = await request(app).post('/api/app/calendar/availability').set(sessionHeaders()).send({ userIds: [USER_ID], from: '2026-11-20', to: '2026-11-20' });
    expect(res.body.people[0]).toMatchObject({ status: 'reconnect', busy: null });
    expect(prismaMock.connectedAccount.update.mock.calls[0][0].data).toEqual({ status: 'revoked' });
  });
});

describe('slots', () => {
  it('always includes the organiser and returns ranked slots with reasons', async () => {
    workspace([member(USER_ID, 'Olivia', 'UTC'), member(OTHER_USER_ID, 'Raj', 'UTC')]);
    prismaMock.connectedAccount.findMany.mockResolvedValue([]);
    const res = await request(app).post('/api/app/calendar/slots').set(sessionHeaders()).send({ attendeeIds: [OTHER_USER_ID], durationMin: 30, from: '2099-01-05', to: '2099-01-05' });
    expect(res.status).toBe(200);
    expect(res.body.slots).toHaveLength(3);
    expect(res.body.slots[0].reason).toMatch(/known calendar|free/i);
    expect(res.body.unknown.map((u: { userId: string }) => u.userId).sort()).toEqual([USER_ID, OTHER_USER_ID].sort());
    const ids = prismaMock.organizationMembership.findMany.mock.calls[0][0].where.userId.in;
    expect(ids).toContain(USER_ID);
  });

  it('refuses a too-short meeting', async () => {
    const res = await request(app).post('/api/app/calendar/slots').set(sessionHeaders()).send({ durationMin: 5, from: '2099-01-05', to: '2099-01-05' });
    expect(res.status).toBe(400);
  });
});

describe('people/resolve', () => {
  it('prefers people called exactly that', async () => {
    prismaMock.organizationMembership.findMany.mockResolvedValue([
      { user: { id: OTHER_USER_ID, firstName: 'Raj', lastName: 'Kumar', email: 'raj@co.test', timezone: null, connectedAccounts: [] } },
      { user: { id: USER_ID, firstName: 'Suraj', lastName: '', email: 'suraj@co.test', timezone: null, connectedAccounts: [{ scopes: ['Calendars.ReadWrite'] }] } },
    ]);
    const res = await request(app).get('/api/app/people/resolve?names=Raj').set(sessionHeaders());
    expect(res.status).toBe(200);
    expect(res.body.results[0]).toMatchObject({ query: 'Raj', match: 'exact' });
    expect(res.body.results[0].people.map((p: { name: string }) => p.name)).toEqual(['Raj Kumar']);
    expect(prismaMock.organizationMembership.findMany.mock.calls[0][0].where.organizationId).toBe(ORG_ID);
  });

  // "Raj Kumar" is in no single column: looking for the whole text in each one found nobody, and
  // Pimon then said a colleague wasn't in the workspace.
  it('finds a person by their full name: every word must match somewhere', async () => {
    prismaMock.organizationMembership.findMany.mockResolvedValue([{ user: { id: OTHER_USER_ID, firstName: 'Raj', lastName: 'Kumar', email: 'raj@co.test', timezone: null, connectedAccounts: [] } }]);
    const res = await request(app).get('/api/app/people/resolve?names=Raj%20Kumar').set(sessionHeaders());
    expect(res.body.results[0]).toMatchObject({ match: 'exact' });
    const { AND } = prismaMock.organizationMembership.findMany.mock.calls[0][0].where.user;
    expect(AND.map((w: { OR: { firstName?: { contains: string } }[] }) => w.OR[0]!.firstName!.contains)).toEqual(['Raj', 'Kumar']);
  });

  it('needs at least one name', async () => {
    const res = await request(app).get('/api/app/people/resolve?names=').set(sessionHeaders());
    expect(res.status).toBe(400);
  });
});

describe('your own events', () => {
  const get = (query: string) => request(app).get(`/api/app/calendar/events?${query}`).set(sessionHeaders());

  it('validates the range and never takes someone else’s id', async () => {
    expect((await get('from=2026-11-23')).status).toBe(400);
    expect((await get('from=2026-11-23&to=2027-01-10')).status).toBe(400); // > 42 days
    expect((await get('from=2026-11-29&to=2026-11-23')).status).toBe(400);
    expect((await get(`from=2026-11-23&to=2026-11-29&userId=${OTHER_USER_ID}`)).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('says so when no calendar is connected, without calling any provider', async () => {
    workspace([member(USER_ID, 'Olivia')]);
    prismaMock.connectedAccount.findMany.mockResolvedValue([]);
    const res = await get('from=2026-11-23&to=2026-11-29');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'not_connected', events: [], timeZone: 'Asia/Kolkata' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reads the signed-in person’s Google events, page by page, and keeps only what should show', async () => {
    workspace([member(USER_ID, 'Olivia')]);
    prismaMock.connectedAccount.findMany.mockResolvedValue([googleAccount(USER_ID, { scopes: ['https://www.googleapis.com/auth/calendar.events'] })]);
    fetchMock
      .mockResolvedValueOnce(
        json(200, {
          items: [
            {
              id: 'a',
              summary: 'Design review',
              start: { dateTime: '2026-11-23T11:00:00+05:30' },
              end: { dateTime: '2026-11-23T11:45:00+05:30' },
              hangoutLink: 'https://meet.google.com/abc',
              htmlLink: 'javascript:alert(1)',
              attendees: [{ self: true, responseStatus: 'tentative' }],
            },
            { id: 'b', summary: 'Declined', start: { dateTime: '2026-11-23T12:00:00Z' }, end: { dateTime: '2026-11-23T13:00:00Z' }, attendees: [{ self: true, responseStatus: 'declined' }] },
            { id: 'c', status: 'cancelled', start: { dateTime: '2026-11-23T12:00:00Z' }, end: { dateTime: '2026-11-23T13:00:00Z' } },
          ],
          nextPageToken: 'p2',
        }),
      )
      .mockResolvedValueOnce(json(200, { items: [{ id: 'd', start: { date: '2026-11-25' }, end: { date: '2026-11-26' }, location: ' Office ' }] }));
    const res = await get('from=2026-11-23&to=2026-11-29');
    expect(res.status).toBe(200);
    const first = new URL(fetchMock.mock.calls[0][0]);
    expect(first.pathname).toBe('/calendar/v3/calendars/primary/events');
    expect(first.searchParams.get('singleEvents')).toBe('true');
    expect(first.searchParams.get('timeMin')).toBe('2026-11-22T18:30:00.000Z'); // Kolkata midnight
    expect(new URL(fetchMock.mock.calls[1][0]).searchParams.get('pageToken')).toBe('p2');
    expect(res.body.status).toBe('connected');
    expect(res.body.events).toEqual([
      {
        id: 'a',
        title: 'Design review',
        allDay: false,
        start: '2026-11-23T05:30:00.000Z',
        end: '2026-11-23T06:15:00.000Z',
        location: null,
        joinUrl: 'https://meet.google.com/abc',
        webUrl: null, // not https → dropped
        tentative: true,
        source: 'GOOGLE',
      },
      { id: 'd', title: '(No title)', allDay: true, start: '2026-11-25', end: '2026-11-26', location: 'Office', joinUrl: null, webUrl: null, tentative: false, source: 'GOOGLE' },
    ]);
  });

  it('reads Microsoft events and never follows a next link off Graph', async () => {
    workspace([member(USER_ID, 'Olivia')]);
    prismaMock.connectedAccount.findMany.mockResolvedValue([googleAccount(USER_ID, { provider: 'MICROSOFT', scopes: ['Calendars.ReadWrite'] })]);
    fetchMock.mockResolvedValueOnce(
      json(200, {
        value: [
          {
            id: 'm1',
            subject: 'Standup',
            start: { dateTime: '2026-11-23T04:00:00.0000000' },
            end: { dateTime: '2026-11-23T04:15:00.0000000' },
            onlineMeeting: { joinUrl: 'https://teams.microsoft.com/l/x' },
            responseStatus: { response: 'accepted' },
          },
          { id: 'm2', subject: 'Gone', isCancelled: true, start: { dateTime: '2026-11-23T05:00:00' }, end: { dateTime: '2026-11-23T06:00:00' } },
        ],
        '@odata.nextLink': 'https://evil.example/steal',
      }),
    );
    const res = await get('from=2026-11-23&to=2026-11-23');
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/^https:\/\/graph\.microsoft\.com\/v1\.0\/me\/calendarView\?/);
    expect(res.body.events).toEqual([
      { id: 'm1', title: 'Standup', allDay: false, start: '2026-11-23T04:00:00.000Z', end: '2026-11-23T04:15:00.000Z', location: null, joinUrl: 'https://teams.microsoft.com/l/x', webUrl: null, tentative: false, source: 'MICROSOFT' },
    ]);
  });

  it('asks to reconnect when the provider refuses', async () => {
    workspace([member(USER_ID, 'Olivia')]);
    prismaMock.connectedAccount.findMany.mockResolvedValue([googleAccount(USER_ID)]);
    fetchMock.mockResolvedValueOnce(json(403, { error: 'insufficient scope' }));
    const res = await get('from=2026-11-23&to=2026-11-23');
    expect(res.body).toMatchObject({ status: 'reconnect', events: [] });
  });
});
