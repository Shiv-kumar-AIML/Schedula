import request from 'supertest';
import { prismaMock, resetPrismaMock, activeMembership, pimonHeaders, sessionHeaders, ORG_ID, USER_ID, OTHER_USER_ID } from '../prismaMock';

// Who can't make a time (D45, docs/06 "Conflicts").

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));
const emitToUsers = jest.fn();
jest.mock('../../src/realtime/socket', () => ({ emitToUsers: (...args: unknown[]) => emitToUsers(...args) }));
const notify = jest.fn();
jest.mock('../../src/services/NotificationService', () => ({ ...jest.requireActual('../../src/services/NotificationService'), notify: (...a: unknown[]) => notify(...a) }));

import app from '../../src/index';

const ENTRY_ID = '66666666-6666-4666-8666-666666666666';
const OTHER_ENTRY = '77777777-7777-4777-8777-777777777777';
const APPROVAL_ID = '88888888-8888-4888-8888-888888888888';

// A Monday far enough ahead, whatever today is.
const monday = (() => {
  const d = new Date(Date.now() + 14 * 86_400_000);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
})();
const at = (hhmm: string) => new Date(`${monday}T${hhmm}:00Z`);

const member = (id: string, firstName: string) => ({ user: { id, firstName, lastName: '', email: `${firstName}@co.test`, timezone: 'UTC' } });
const people = [member(USER_ID, 'Olivia'), member(OTHER_USER_ID, 'Raj')];

const entry = (over: Record<string, unknown> = {}) => ({
  id: ENTRY_ID,
  organizationId: ORG_ID,
  createdById: USER_ID,
  kind: 'MEETING',
  title: 'Design review',
  notes: null,
  location: null,
  allDay: false,
  urgent: false,
  instant: false,
  meetingStatus: 'SCHEDULED',
  endedAt: null,
  startAt: at('11:00'),
  endAt: at('11:30'),
  startDate: null,
  endDate: null,
  createdBy: { id: USER_ID, firstName: 'Olivia', lastName: null },
  attendees: [{ response: 'PENDING', user: { id: OTHER_USER_ID, firstName: 'Raj', lastName: null } }],
  ...over,
});
/** Something else on Raj's calendar. */
const rajBusy = (from: string, to: string, over: Record<string, unknown> = {}) =>
  entry({ id: OTHER_ENTRY, title: 'Secret board call', createdById: OTHER_USER_ID, createdBy: { id: OTHER_USER_ID, firstName: 'Raj', lastName: null }, attendees: [], startAt: at(from), endAt: at(to), ...over });

const meeting = { kind: 'MEETING', title: 'Design review', date: monday, start: '11:00', end: '11:30', attendeeIds: [OTHER_USER_ID] };
const post = (body: object) => request(app).post('/api/app/calendar/entries').set(sessionHeaders()).send(body);
const check = (body: object = {}) => request(app).post('/api/app/calendar/conflicts').set(sessionHeaders()).send({ date: monday, start: '11:00', end: '11:30', attendeeIds: [OTHER_USER_ID], ...body });
const raj = (res: request.Response) => res.body.people.find((p: { userId: string }) => p.userId === OTHER_USER_ID);

beforeEach(() => {
  resetPrismaMock();
  emitToUsers.mockReset();
  notify.mockReset();
  prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership('MEMBER'));
  prismaMock.organizationMembership.findMany.mockImplementation(async (args: { where: { userId?: { in: string[] } } }) => people.filter((p) => !args.where.userId || args.where.userId.in.includes(p.user.id)));
  prismaMock.organization.findUnique.mockResolvedValue({ timezone: 'UTC' });
  prismaMock.userPreference.findMany.mockResolvedValue([]);
  prismaMock.connectedAccount.findMany.mockResolvedValue([]);
  prismaMock.calendarEntry.findMany.mockResolvedValue([]);
  prismaMock.calendarEntry.create.mockResolvedValue(entry());
});

describe('POST /calendar/conflicts', () => {
  it('says who is busy and when — never with what — and offers free times near it', async () => {
    prismaMock.calendarEntry.findMany.mockResolvedValue([rajBusy('11:15', '12:00')]);
    const res = await check();
    expect(res.status).toBe(200);
    expect(raj(res)).toMatchObject({ state: 'busy', busy: [{ start: at('11:15').toISOString(), end: at('12:00').toISOString() }] });
    expect(JSON.stringify(res.body)).not.toContain('Secret');
    expect(res.body.suggestions.length).toBeGreaterThan(0);
    for (const s of res.body.suggestions) expect(new Date(s.end) <= at('11:15') || new Date(s.start) >= at('12:00')).toBe(true);
    expect(res.body.people[0]).toMatchObject({ userId: USER_ID, isYou: true, state: 'free' });
  });

  it('someone on approved leave is away, without saying which leave', async () => {
    prismaMock.employeeProfile.findMany.mockResolvedValue([
      { userId: OTHER_USER_ID, locationId: null, leaveRequests: [{ startDate: new Date(`${monday}T00:00:00Z`), endDate: new Date(`${monday}T00:00:00Z`), startHalf: false, endHalf: false }] },
    ]);
    const res = await check();
    expect(raj(res)).toMatchObject({ state: 'away', awayReason: 'leave' });
    expect(prismaMock.employeeProfile.findMany.mock.calls[0][0].select.leaveRequests.where.status).toBe('APPROVED');
    for (const s of res.body.suggestions) expect(s.start.slice(0, 10)).not.toBe(monday);
  });

  it('a half-day leave leaves the other half free', async () => {
    prismaMock.employeeProfile.findMany.mockResolvedValue([
      { userId: OTHER_USER_ID, locationId: null, leaveRequests: [{ startDate: new Date(`${monday}T00:00:00Z`), endDate: new Date(`${monday}T00:00:00Z`), startHalf: true, endHalf: false }] },
    ]);
    expect(raj(await check()).state).toBe('free'); // 11:00, before the afternoon off
    expect(raj(await check({ start: '15:00', end: '15:30' })).state).toBe('away');
  });

  it('a holiday counts only at its own office', async () => {
    prismaMock.employeeProfile.findMany.mockResolvedValue([{ userId: OTHER_USER_ID, locationId: 'pune', leaveRequests: [] }]);
    prismaMock.holiday.findMany.mockResolvedValue([{ date: new Date(`${monday}T00:00:00Z`), locationId: 'delhi' }]);
    expect(raj(await check()).state).toBe('free');
    prismaMock.holiday.findMany.mockResolvedValue([{ date: new Date(`${monday}T00:00:00Z`), locationId: null }]);
    expect(raj(await check())).toMatchObject({ state: 'away', awayReason: 'holiday' });
  });

  it('a meeting they declined, or one that ended early, does not keep them busy', async () => {
    prismaMock.calendarEntry.findMany.mockResolvedValue([entry({ id: OTHER_ENTRY, createdById: 'x', createdBy: { id: 'x', firstName: 'X', lastName: null }, attendees: [{ response: 'DECLINED', user: { id: OTHER_USER_ID, firstName: 'Raj', lastName: null } }] })]);
    expect(raj(await check()).state).toBe('free');
    prismaMock.calendarEntry.findMany.mockResolvedValue([rajBusy('10:00', '12:00', { meetingStatus: 'ENDED', endedAt: at('10:20') })]);
    expect(raj(await check()).state).toBe('free');
  });

  it('outside working hours is a heads-up, and the meeting being moved never clashes with itself', async () => {
    expect(raj(await check({ start: '20:00', end: '20:30' })).state).toBe('outside_hours');
    prismaMock.calendarEntry.findMany.mockResolvedValue([entry()]);
    expect(raj(await check()).state).toBe('busy');
    expect(raj(await check({ excludeId: ENTRY_ID })).state).toBe('free');
  });

  it('validates, stays inside the workspace, and is not open to Pimon’s key', async () => {
    expect((await check({ end: '10:00' })).status).toBe(400);
    expect((await check({ attendeeIds: ['77777777-7777-4777-8777-777777777777'] })).status).toBe(400);
    expect((await check({ organizationId: 'x' })).status).toBe(400);
    expect((await request(app).post('/api/app/calendar/conflicts').set(pimonHeaders()).send({ date: monday, start: '11:00', end: '11:30' })).status).toBe(403);
  });
});

describe('making a meeting over a conflict', () => {
  beforeEach(() => prismaMock.calendarEntry.findMany.mockResolvedValue([rajBusy('11:00', '12:00')]));

  it('stops with who and when, and saves nothing', async () => {
    const res = await post(meeting);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'CONFLICT', message: 'Raj is busy 11:00 AM – 12:00 PM.', conflicts: [{ userId: OTHER_USER_ID, state: 'busy' }] });
    expect(res.body.suggestions.length).toBeGreaterThan(0);
    expect(prismaMock.calendarEntry.create).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('goes ahead once the organiser has said yes to exactly those people', async () => {
    expect((await post({ ...meeting, acceptedConflicts: [USER_ID] })).status).toBe(409); // someone else's name doesn't count
    expect((await post({ ...meeting, acceptedConflicts: [OTHER_USER_ID] })).status).toBe(201);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: OTHER_USER_ID, kind: 'meeting.invited', title: 'Olivia invited you to Design review', entityId: ENTRY_ID }));
  });

  it('an urgent meeting is booked over it, and says it’s urgent', async () => {
    prismaMock.calendarEntry.create.mockResolvedValue(entry({ urgent: true }));
    expect((await post({ ...meeting, urgent: true })).status).toBe(201);
    expect(prismaMock.calendarEntry.create.mock.calls[0][0].data.urgent).toBe(true);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ kind: 'meeting.urgent', title: 'Urgent: Olivia needs you in Design review' }));
    expect((await post({ kind: 'BUSY', title: 'x', date: monday, start: '11:00', end: '12:00', urgent: true })).status).toBe(400);
  });

  it('your own busy time and all-day entries are never stopped', async () => {
    expect((await post({ kind: 'BUSY', title: 'Focus', date: monday, start: '11:00', end: '12:00' })).status).toBe(201);
    expect((await post({ kind: 'MEETING', title: 'Offsite', allDay: true, date: monday, attendeeIds: [OTHER_USER_ID] })).status).toBe(201);
  });
});

describe('changing a meeting', () => {
  const put = (body: object) => request(app).put(`/api/app/calendar/entries/${ENTRY_ID}`).set(sessionHeaders()).send(body);
  const saved = () => prismaMock.$transaction.mock.calls.length;

  beforeEach(() => {
    prismaMock.calendarEntry.findFirst.mockResolvedValue(null).mockResolvedValueOnce(entry()); // read once; it has no chat yet
    prismaMock.calendarEntry.findMany.mockResolvedValue([entry(), rajBusy('11:00', '12:00'), rajBusy('15:00', '16:00')]);
    prismaMock.calendarEntry.update.mockResolvedValue(entry());
  });

  it('a new title or agenda at the same time asks nothing', async () => {
    expect((await put({ ...meeting, title: 'New name' })).status).toBe(200);
    expect(prismaMock.calendarEntryAttendee.updateMany).not.toHaveBeenCalled(); // answers stand
    expect(notify).not.toHaveBeenCalled();
  });

  it('moving it onto someone’s busy time stops; moving it to a free one tells them and asks again', async () => {
    expect((await put({ ...meeting, start: '15:00', end: '15:30' })).status).toBe(409);
    expect(saved()).toBe(0);
    prismaMock.calendarEntry.findFirst.mockResolvedValueOnce(entry());
    prismaMock.calendarEntry.update.mockResolvedValue(entry({ startAt: at('13:00'), endAt: at('13:30') }));
    expect((await put({ ...meeting, start: '13:00', end: '13:30' })).status).toBe(200);
    expect(prismaMock.calendarEntryAttendee.updateMany).toHaveBeenCalledWith({ where: { entryId: ENTRY_ID }, data: { response: 'PENDING', respondedAt: null } });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ kind: 'meeting.changed', title: 'Olivia moved Design review', body: expect.stringContaining('1:00 PM – 1:30 PM') }));
  });

  it('cancelling tells the people who were coming, and a chat card about it stays without a link', async () => {
    prismaMock.meetingDocument.findMany.mockResolvedValue([]);
    const res = await request(app).delete(`/api/app/calendar/entries/${ENTRY_ID}`).set(sessionHeaders());
    expect(res.status).toBe(204);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ kind: 'meeting.changed', title: 'Olivia cancelled Design review' }));
    expect(notify.mock.calls[0][0].entityId).toBeUndefined(); // nothing left to open
    expect(prismaMock.message.updateMany).toHaveBeenCalledWith({ where: { organizationId: ORG_ID, meetingId: ENTRY_ID }, data: { meetingId: null } });
  });
});

describe('Pimon proposing over a conflict', () => {
  const payload = { kind: 'MEETING', title: 'Design review', date: monday, start: '11:00', end: '11:30', attendeeIds: [OTHER_USER_ID] };

  it('the card names who is busy, and confirming it accepts only them', async () => {
    prismaMock.calendarEntry.findMany.mockResolvedValue([rajBusy('11:00', '12:00')]);
    prismaMock.approvalRequest.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: APPROVAL_ID, status: 'PENDING', createdAt: new Date(), decidedAt: null, resultText: null, resultEntityId: null, ...data }));
    const res = await request(app).post('/api/app/approvals').set(pimonHeaders()).send({ action: 'calendar_entry.create', conversationId: ENTRY_ID, payload });
    expect(res.status).toBe(201);
    expect(res.body.approval.details).toContain('⚠ Raj is busy 11:00 AM – 12:00 PM');
    expect(prismaMock.approvalRequest.create.mock.calls[0][0].data.payload.acceptedConflicts).toEqual([OTHER_USER_ID]);
  });

  it('someone who became busy after the card was shown stops it on Confirm, with the reason', async () => {
    const { hashOf } = require('../../src/services/ApprovalService');
    const storedPayload = { ...payload, notes: null, location: null, allDay: false, urgent: false, acceptedConflicts: [] };
    const row = { id: APPROVAL_ID, organizationId: ORG_ID, requesterId: USER_ID, conversationId: ENTRY_ID, action: 'calendar_entry.create', payload: storedPayload, payloadHash: hashOf('calendar_entry.create', storedPayload), summary: 's', details: [], status: 'PENDING', expiresAt: new Date(Date.now() + 60_000), createdAt: new Date(), decidedAt: null, resultText: null, resultEntityId: null };
    prismaMock.approvalRequest.findFirst.mockResolvedValue(row);
    prismaMock.approvalRequest.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.approvalRequest.update.mockImplementation(async ({ data }: { data: object }) => ({ ...row, ...data }));
    prismaMock.calendarEntry.findMany.mockResolvedValue([rajBusy('11:00', '12:00')]);
    const res = await request(app).post(`/api/app/approvals/${APPROVAL_ID}/approve`).set(sessionHeaders());
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/Raj is busy 11:00 AM/);
    expect(prismaMock.calendarEntry.create).not.toHaveBeenCalled();
  });
});
