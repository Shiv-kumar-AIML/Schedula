import request from 'supertest';
import { prismaMock, resetPrismaMock, activeMembership, pimonHeaders, USER_ID, OTHER_USER_ID, ORG_ID } from '../prismaMock';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));
const emitToUsers = jest.fn();
jest.mock('../../src/realtime/socket', () => ({ emitToUsers: (...args: unknown[]) => emitToUsers(...args) }));

import app from '../../src/index';
import { signAccessToken } from '../../src/utils/sessionToken';
import { hashOf } from '../../src/services/ApprovalService';

const APPROVAL_ID = '88888888-8888-4888-8888-888888888888';
const CONVERSATION_ID = '99999999-9999-4999-8999-999999999999';
const STRANGER = '77777777-7777-4777-8777-777777777777';

/** The person's own browser session (source "manual"). */
const manual = (r: request.Test) => r.set('Cookie', `skedula_access_token=${signAccessToken({ sub: USER_ID, org: ORG_ID })}; XSRF-TOKEN=t`).set('X-XSRF-TOKEN', 't');

const people = [
  { user: { id: USER_ID, firstName: 'Olivia', lastName: '', email: 'olivia@co.test', timezone: 'Asia/Kolkata' } },
  { user: { id: OTHER_USER_ID, firstName: 'Raj', lastName: '', email: 'raj@co.test', timezone: 'Asia/Kolkata' } },
];

const lunch = { kind: 'BUSY', title: 'Lunch', date: '2026-11-20', start: '13:00', end: '14:00' };
// What propose() stores: the normalised input.
const storedLunch = { ...lunch, notes: null, location: null, allDay: false, attendeeIds: [], urgent: false, acceptedConflicts: [] };

const stored = (overrides: Record<string, unknown> = {}) => ({
  id: APPROVAL_ID,
  organizationId: ORG_ID,
  requesterId: USER_ID,
  conversationId: CONVERSATION_ID,
  action: 'calendar_entry.create',
  payload: storedLunch,
  payloadHash: hashOf('calendar_entry.create', storedLunch),
  summary: 'Add busy time “Lunch” to your calendar',
  details: [],
  status: 'PENDING',
  expiresAt: new Date(Date.now() + 10 * 60_000),
  decidedAt: null,
  resultEntityId: null,
  resultText: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

beforeEach(() => {
  resetPrismaMock();
  emitToUsers.mockReset();
  prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership('MEMBER'));
  prismaMock.organizationMembership.findMany.mockImplementation(async (args: { where: { userId?: { in: string[] } } }) =>
    people.filter((p) => !args.where.userId || args.where.userId.in.includes(p.user.id)),
  );
  prismaMock.organization.findUnique.mockResolvedValue({ timezone: 'UTC' });
  prismaMock.userPreference.findMany.mockResolvedValue([]);
  prismaMock.approvalRequest.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => stored(data));
});

describe('Pimon proposes', () => {
  const propose = (body: unknown) => request(app).post('/api/app/approvals').set(pimonHeaders()).send(body as object);

  it('validates the operation and stores it with a code-written summary — and changes nothing', async () => {
    const res = await propose({ action: 'calendar_entry.create', conversationId: CONVERSATION_ID, payload: lunch });
    expect(res.status).toBe(201);
    const { data } = prismaMock.approvalRequest.create.mock.calls[0][0];
    expect(data).toMatchObject({ requesterId: USER_ID, organizationId: ORG_ID, conversationId: CONVERSATION_ID, payload: storedLunch, payloadHash: hashOf('calendar_entry.create', storedLunch) });
    expect(data.summary).toBe('Add busy time “Lunch” to your calendar');
    expect(data.details[0]).toBe('Fri 20 Nov, 1:00 PM – 2:00 PM · Asia/Kolkata');
    expect(data.expiresAt.getTime() - Date.now()).toBeGreaterThan(14 * 60_000);
    expect(res.body.approval).toMatchObject({ id: APPROVAL_ID, status: 'PENDING' });
    expect(prismaMock.calendarEntry.create).not.toHaveBeenCalled();
  });

  it('refuses bad proposals with a reason Pimon can read', async () => {
    expect((await propose({ action: 'user.delete', conversationId: CONVERSATION_ID, payload: {} })).status).toBe(400);
    expect((await propose({ action: 'calendar_entry.create', conversationId: 'nope', payload: lunch })).status).toBe(400);
    const bad = await propose({ action: 'calendar_entry.create', conversationId: CONVERSATION_ID, payload: { ...lunch, end: '12:00' } });
    expect(bad.body.message).toMatch(/end must be after/);
    const stranger = await propose({ action: 'calendar_entry.create', conversationId: CONVERSATION_ID, payload: { ...lunch, kind: 'MEETING', attendeeIds: [STRANGER] } });
    expect(stranger.status).toBe(400);
    expect(prismaMock.approvalRequest.create).not.toHaveBeenCalled();
  });
});

describe('the person decides', () => {

  it('Pimon can never confirm its own proposal', async () => {
    const res = await request(app).post(`/api/app/approvals/${APPROVAL_ID}/approve`).set(pimonHeaders());
    expect(res.status).toBe(403);
    expect(prismaMock.approvalRequest.findFirst).not.toHaveBeenCalled();
    expect(prismaMock.calendarEntry.create).not.toHaveBeenCalled();
  });

  it('someone else’s approval is 404', async () => {
    prismaMock.approvalRequest.findFirst.mockResolvedValue(null);
    const res = await manual(request(app).post(`/api/app/approvals/${APPROVAL_ID}/approve`));
    expect(res.status).toBe(404);
    expect(prismaMock.approvalRequest.findFirst.mock.calls[0][0].where).toEqual({ id: APPROVAL_ID, organizationId: ORG_ID, requesterId: USER_ID });
  });

  it('confirming runs it once and reports what really happened', async () => {
    prismaMock.approvalRequest.findFirst.mockResolvedValue(stored());
    prismaMock.approvalRequest.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.calendarEntry.create.mockResolvedValue({ id: 'entry-1', kind: 'BUSY', title: 'Lunch', createdBy: { firstName: 'Olivia', lastName: null }, attendees: [] });
    prismaMock.approvalRequest.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => stored(data));
    const res = await manual(request(app).post(`/api/app/approvals/${APPROVAL_ID}/approve`));
    expect(res.status).toBe(200);
    expect(prismaMock.approvalRequest.updateMany).toHaveBeenCalledWith({ where: { id: APPROVAL_ID, status: 'PENDING' }, data: { status: 'EXECUTING' } });
    const entry = prismaMock.calendarEntry.create.mock.calls[0][0].data;
    expect(entry.startAt.toISOString()).toBe('2026-11-20T07:30:00.000Z'); // 1 pm Kolkata
    expect(res.body.approval).toMatchObject({ status: 'APPROVED', resultEntityId: 'entry-1' });
    expect(res.body.approval.resultText).toMatch(/Busy time “Lunch” added to your calendar: Fri 20 Nov, 1:00 PM – 2:00 PM/);
  });

  it('a second click does not run it again', async () => {
    prismaMock.approvalRequest.findFirst.mockResolvedValue(stored());
    prismaMock.approvalRequest.updateMany.mockResolvedValue({ count: 0 }); // the first click already claimed it
    prismaMock.approvalRequest.findUnique.mockResolvedValue(stored({ status: 'APPROVED' }));
    const res = await manual(request(app).post(`/api/app/approvals/${APPROVAL_ID}/approve`));
    expect(res.status).toBe(200);
    expect(prismaMock.calendarEntry.create).not.toHaveBeenCalled();
  });

  it('an expired or tampered request changes nothing', async () => {
    prismaMock.approvalRequest.findFirst.mockResolvedValueOnce(stored({ expiresAt: new Date(Date.now() - 1000) }));
    prismaMock.approvalRequest.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => stored(data));
    expect((await manual(request(app).post(`/api/app/approvals/${APPROVAL_ID}/approve`))).status).toBe(410);
    prismaMock.approvalRequest.findFirst.mockResolvedValueOnce(stored({ payload: { ...storedLunch, end: '23:00' } }));
    expect((await manual(request(app).post(`/api/app/approvals/${APPROVAL_ID}/approve`))).status).toBe(409);
    expect(prismaMock.calendarEntry.create).not.toHaveBeenCalled();
  });

  it('cancelling marks it rejected; nothing is created', async () => {
    prismaMock.approvalRequest.findFirst.mockResolvedValue(stored());
    prismaMock.approvalRequest.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.approvalRequest.findUnique.mockResolvedValue(stored({ status: 'REJECTED' }));
    const res = await manual(request(app).post(`/api/app/approvals/${APPROVAL_ID}/reject`));
    expect(res.status).toBe(200);
    expect(res.body.approval.status).toBe('REJECTED');
    expect(prismaMock.calendarEntry.create).not.toHaveBeenCalled();
  });

  it('lists your approvals for one conversation', async () => {
    prismaMock.approvalRequest.findMany.mockResolvedValue([stored({ expiresAt: new Date(Date.now() - 1000) })]);
    const res = await request(app).get(`/api/app/approvals?conversationId=${CONVERSATION_ID}`).set(pimonHeaders());
    expect(res.body.approvals[0].status).toBe('EXPIRED'); // shown as expired once its time is up
    expect(prismaMock.approvalRequest.findMany.mock.calls[0][0].where).toEqual({ organizationId: ORG_ID, requesterId: USER_ID, conversationId: CONVERSATION_ID });
  });
});
