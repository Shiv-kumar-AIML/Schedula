import request from 'supertest';
import { prismaMock, resetPrismaMock, activeMembership, sessionHeaders, USER_ID, OTHER_USER_ID } from '../prismaMock';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));
const emitToUsers = jest.fn();
jest.mock('../../src/realtime/socket', () => ({ emitToUsers: (...args: unknown[]) => emitToUsers(...args) }));

import app from '../../src/index';

const ENTRY_ID = '66666666-6666-4666-8666-666666666666';
const STRANGER = '77777777-7777-4777-8777-777777777777';

const member = (id: string, first: string) => ({ user: { id, firstName: first, lastName: '', email: `${first.toLowerCase()}@co.test`, timezone: 'Asia/Kolkata' } });
const people = [member(USER_ID, 'Olivia'), member(OTHER_USER_ID, 'Raj')];

const entry = (overrides: Record<string, unknown> = {}) => ({
  id: ENTRY_ID,
  organizationId: 'org',
  createdById: USER_ID,
  kind: 'MEETING',
  title: 'Design review',
  notes: null,
  location: 'Room 2',
  allDay: false,
  startAt: new Date('2026-11-23T05:30:00Z'),
  endAt: new Date('2026-11-23T06:15:00Z'),
  startDate: null,
  endDate: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  createdBy: { id: USER_ID, firstName: 'Olivia', lastName: null },
  attendees: [{ user: { id: OTHER_USER_ID, firstName: 'Raj', lastName: null } }],
  ...overrides,
});

const post = (body: unknown) => request(app).post('/api/app/calendar/entries').set(sessionHeaders()).send(body as object);
const meeting = { kind: 'MEETING', title: 'Design review', date: '2026-11-23', start: '11:00', end: '11:45', location: 'Room 2', attendeeIds: [OTHER_USER_ID] };

beforeEach(() => {
  resetPrismaMock();
  emitToUsers.mockReset();
  prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership('MEMBER'));
  prismaMock.organizationMembership.findMany.mockImplementation(async (args: { where: { userId?: { in: string[] } } }) =>
    people.filter((p) => !args.where.userId || args.where.userId.in.includes(p.user.id)),
  );
  prismaMock.organization.findUnique.mockResolvedValue({ timezone: 'UTC' });
  prismaMock.userPreference.findMany.mockResolvedValue([]);
});

describe('adding to your calendar', () => {
  it('validates before saving anything', async () => {
    expect((await post({ ...meeting, title: '  ' })).status).toBe(400);
    expect((await post({ ...meeting, start: '12:00', end: '11:00' })).body.message).toMatch(/end must be after/);
    expect((await post({ ...meeting, start: undefined })).status).toBe(400);
    expect((await post({ ...meeting, date: '2026-02-31' })).status).toBe(400); // no rollover into March
    expect((await post({ ...meeting, date: '2026-00-10' })).status).toBe(400);
    expect((await post({ ...meeting, kind: 'BUSY' })).body.message).toMatch(/just for you/);
    expect((await post({ ...meeting, organizationId: 'x' })).status).toBe(400); // never from the body
    expect((await post({ kind: 'BUSY', title: 'Leave', allDay: true, date: '2026-11-23', endDate: '2027-01-30' })).status).toBe(400);
    expect(prismaMock.calendarEntry.create).not.toHaveBeenCalled();
  });

  it('refuses to invite someone outside the workspace', async () => {
    const res = await post({ ...meeting, attendeeIds: [STRANGER] });
    expect(res.status).toBe(400);
    expect(prismaMock.calendarEntry.create).not.toHaveBeenCalled();
  });

  it('saves a meeting in the creator’s timezone, records it and tells the people invited', async () => {
    prismaMock.calendarEntry.create.mockResolvedValue(entry());
    const res = await post({ ...meeting, attendeeIds: [OTHER_USER_ID, USER_ID] });
    expect(res.status).toBe(201);
    const { data } = prismaMock.calendarEntry.create.mock.calls[0][0];
    expect(data).toMatchObject({ createdById: USER_ID, kind: 'MEETING', allDay: false, location: 'Room 2', notes: null });
    expect(data.startAt.toISOString()).toBe('2026-11-23T05:30:00.000Z'); // 11:00 in Kolkata
    expect(data.endAt.toISOString()).toBe('2026-11-23T06:15:00.000Z');
    expect(data.attendees.create).toEqual([{ organizationId: expect.any(String), userId: OTHER_USER_ID }]); // you're not your own guest
    expect(prismaMock.auditEvent.create).toHaveBeenCalled();
    expect(emitToUsers).toHaveBeenCalledWith(expect.any(String), [OTHER_USER_ID], 'calendar:changed', expect.objectContaining({ action: 'added', title: 'Design review', by: 'Olivia' }));
    expect(res.body.event).toMatchObject({ id: `skedula:${ENTRY_ID}`, source: 'SKEDULA', skedula: { kind: 'MEETING', canEdit: true, attendees: [{ name: 'Raj' }] } });
  });

  it('stores all-day busy time as floating days', async () => {
    prismaMock.calendarEntry.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => entry({ ...data, attendees: [] }));
    const res = await post({ kind: 'BUSY', title: 'Leave', allDay: true, date: '2026-11-25', endDate: '2026-11-26' });
    expect(res.status).toBe(201);
    const { data } = prismaMock.calendarEntry.create.mock.calls[0][0];
    expect(data).toMatchObject({ startDate: '2026-11-25', endDate: '2026-11-27' }); // end exclusive
    expect(data.startAt.toISOString()).toBe('2026-11-24T18:30:00.000Z');
    expect(res.body.event).toMatchObject({ allDay: true, start: '2026-11-25', end: '2026-11-27' });
    expect(emitToUsers).toHaveBeenCalledWith(expect.any(String), [], 'calendar:changed', expect.anything());
  });
});

describe('changing and removing', () => {
  it('only the person who added it can change it; others get 404/403', async () => {
    expect((await request(app).put('/api/app/calendar/entries/not-a-uuid').set(sessionHeaders()).send(meeting)).status).toBe(400);
    prismaMock.calendarEntry.findFirst.mockResolvedValueOnce(null);
    expect((await request(app).put(`/api/app/calendar/entries/${ENTRY_ID}`).set(sessionHeaders()).send(meeting)).status).toBe(404);
    prismaMock.calendarEntry.findFirst.mockResolvedValueOnce(entry({ createdById: OTHER_USER_ID }));
    expect((await request(app).delete(`/api/app/calendar/entries/${ENTRY_ID}`).set(sessionHeaders())).status).toBe(403);
    const where = prismaMock.calendarEntry.findFirst.mock.calls[0][0].where;
    expect(where).toMatchObject({ id: ENTRY_ID, organizationId: expect.any(String) }); // always scoped to the workspace
    expect(prismaMock.calendarEntry.delete).not.toHaveBeenCalled();
  });

  it('removes your own entry and tells the people who were invited', async () => {
    prismaMock.calendarEntry.findFirst.mockResolvedValueOnce(entry());
    prismaMock.meetingDocument.findMany.mockResolvedValue([]);
    const res = await request(app).delete(`/api/app/calendar/entries/${ENTRY_ID}`).set(sessionHeaders());
    expect(res.status).toBe(204);
    expect(prismaMock.calendarEntry.delete).toHaveBeenCalledWith({ where: { id: ENTRY_ID } });
    expect(emitToUsers).toHaveBeenCalledWith(expect.any(String), [OTHER_USER_ID], 'calendar:changed', expect.objectContaining({ action: 'removed' }));
  });

  it('a change tells both the people dropped and the people added', async () => {
    prismaMock.calendarEntry.findFirst.mockResolvedValueOnce(entry());
    prismaMock.$transaction.mockResolvedValueOnce([{ count: 1 }, entry({ attendees: [] })]);
    const res = await request(app).put(`/api/app/calendar/entries/${ENTRY_ID}`).set(sessionHeaders()).send({ ...meeting, attendeeIds: [] });
    expect(res.status).toBe(200);
    expect(emitToUsers).toHaveBeenCalledWith(expect.any(String), [OTHER_USER_ID], 'calendar:changed', expect.objectContaining({ action: 'changed' }));
  });
});

describe('Skedula entries count as busy', () => {
  it('blocks the scheduler even for someone without a connected calendar, who stays “unknown”', async () => {
    prismaMock.connectedAccount.findMany.mockResolvedValue([]);
    // Raj is in a Skedula meeting 10:00–17:00 Kolkata on the day.
    prismaMock.calendarEntry.findMany.mockResolvedValue([
      entry({ createdById: OTHER_USER_ID, createdBy: { id: OTHER_USER_ID, firstName: 'Raj', lastName: null }, attendees: [], startAt: new Date('2026-11-23T04:30:00Z'), endAt: new Date('2026-11-23T11:30:00Z') }),
    ]);
    const avail = await request(app).post('/api/app/calendar/availability').set(sessionHeaders()).send({ userIds: [OTHER_USER_ID], from: '2026-11-23', to: '2026-11-23' });
    expect(avail.body.people[0]).toMatchObject({ status: 'not_connected', calendarKnown: false, busy: [{ start: '2026-11-23T04:30:00.000Z', end: '2026-11-23T11:30:00.000Z' }] });

    const slots = await request(app).post('/api/app/calendar/slots').set(sessionHeaders()).send({ attendeeIds: [OTHER_USER_ID], durationMin: 30, from: '2026-11-23', to: '2026-11-23' });
    expect(slots.status).toBe(200);
    for (const s of slots.body.slots) expect(new Date(s.start) >= new Date('2026-11-23T11:30:00Z') || new Date(s.end) <= new Date('2026-11-23T04:30:00Z')).toBe(true);
    expect(slots.body.unknown.map((u: { name: string }) => u.name)).toContain('Raj');
  });

  it('your calendar view shows your Skedula entries even with no calendar connected', async () => {
    prismaMock.connectedAccount.findMany.mockResolvedValue([]);
    prismaMock.calendarEntry.findMany.mockResolvedValue([entry()]);
    const res = await request(app).get('/api/app/calendar/events?from=2026-11-23&to=2026-11-23').set(sessionHeaders());
    expect(res.body.status).toBe('not_connected');
    expect(res.body.events).toHaveLength(1);
    expect(res.body.events[0]).toMatchObject({ title: 'Design review', source: 'SKEDULA', skedula: { organizer: { name: 'Olivia' } } });
  });
});
