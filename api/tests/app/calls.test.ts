import request from 'supertest';
import { prismaMock, resetPrismaMock, activeMembership, pimonHeaders, sessionHeaders, ORG_ID, TEAM_ID, USER_ID, OTHER_USER_ID } from '../prismaMock';

// Calls from a chat (D46, docs/07 "Calls").

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));
const emitToUsers = jest.fn();
jest.mock('../../src/realtime/socket', () => ({ emitToUsers: (...args: unknown[]) => emitToUsers(...args) }));
const notify = jest.fn();
jest.mock('../../src/services/NotificationService', () => ({ ...jest.requireActual('../../src/services/NotificationService'), notify: (...a: unknown[]) => notify(...a) }));

import app from '../../src/index';
import { closeEmptyMeetings } from '../../src/services/MeetingService';

const CHAT = '77777777-7777-4777-8777-777777777777';
const CALL = '66666666-6666-4666-8666-666666666666';
const PRIYA = '33333333-3333-4333-8333-333333333333';
const APPROVAL_ID = '88888888-8888-4888-8888-888888888888';

const NAMES: Record<string, string> = { [USER_ID]: 'Olivia', [OTHER_USER_ID]: 'Raj', [PRIYA]: 'Priya' };
const user = (id: string) => ({ id, firstName: NAMES[id], lastName: '', email: `${id}@co.test`, avatarUrl: null, timezone: 'UTC' });
const busyNow = (userId: string) => ({
  id: 'other',
  createdById: userId,
  createdBy: user(userId),
  attendees: [],
  startAt: new Date(Date.now() - 10 * 60_000),
  endAt: new Date(Date.now() + 20 * 60_000),
  meetingStatus: 'SCHEDULED',
  endedAt: null,
});
const callRow = (over: Record<string, unknown> = {}) => ({
  id: CALL,
  title: 'Dev Team call',
  instant: true,
  urgent: false,
  createdById: USER_ID,
  startAt: new Date(),
  startedAt: null,
  endAt: new Date(Date.now() + 30 * 60_000),
  allDay: false,
  meetingStatus: 'LIVE',
  attendees: [{ userId: OTHER_USER_ID }, { userId: PRIYA }],
  ...over,
});
const chat = (kind: 'TEAM' | 'GROUP' | 'MEETING' = 'TEAM', people = [USER_ID, OTHER_USER_ID, PRIYA]) => {
  prismaMock.conversation.findFirst.mockResolvedValue({ id: CHAT, organizationId: ORG_ID, kind, teamId: kind === 'TEAM' ? TEAM_ID : null, title: kind === 'TEAM' ? null : 'Launch crew' });
  prismaMock.teamMembership.findUnique.mockResolvedValue({ id: 'tm' });
  prismaMock.conversationMember.findUnique.mockResolvedValue({ leftAt: null });
  prismaMock.teamMembership.findMany.mockResolvedValue(people.map((userId) => ({ userId })));
  prismaMock.conversationMember.findMany.mockResolvedValue(people.map((userId) => ({ userId })));
};
const start = (body: object = {}) => request(app).post(`/api/app/chat/conversations/${CHAT}/call`).set(sessionHeaders()).send(body);
const rung = () => emitToUsers.mock.calls.find((c) => c[2] === 'call:ringing');

beforeEach(() => {
  resetPrismaMock();
  emitToUsers.mockReset();
  notify.mockReset();
  process.env.LIVEKIT_URL = 'ws://localhost:7880';
  process.env.LIVEKIT_API_KEY = 'k';
  process.env.LIVEKIT_API_SECRET = 'a-secret-that-is-long-enough-for-livekit';
  prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership('MEMBER'));
  // Serves both peopleIn (user) and activeMemberIds/recipientIds (userId).
  prismaMock.organizationMembership.findMany.mockImplementation(async (args: { where: { userId: { in: string[] } } }) => args.where.userId.in.filter((id) => NAMES[id]).map((id) => ({ userId: id, user: user(id) })));
  prismaMock.organization.findUnique.mockResolvedValue({ timezone: 'UTC' });
  prismaMock.userPreference.findMany.mockResolvedValue([]);
  prismaMock.connectedAccount.findMany.mockResolvedValue([]);
  prismaMock.calendarEntry.findMany.mockResolvedValue([]);
  prismaMock.calendarEntry.findFirst.mockResolvedValue(null);
  prismaMock.calendarEntry.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => callRow({ title: data.title, urgent: data.urgent, meetingStatus: 'SCHEDULED' }));
  prismaMock.team.findUnique.mockResolvedValue({ name: 'Dev Team' });
  prismaMock.user.findUnique.mockImplementation(async (args: { where: { id: string } }) => user(args.where.id));
  prismaMock.user.findMany.mockImplementation(async (args: { where: { id: { in: string[] } } }) => args.where.id.in.map(user));
  prismaMock.message.create.mockResolvedValue({ id: 'card' });
  prismaMock.message.findFirst.mockResolvedValue(null);
  prismaMock.message.findUniqueOrThrow.mockResolvedValue({ id: 'card', conversationId: CHAT, kind: 'CALL', body: 'x', createdAt: new Date(), editedAt: null, deletedAt: null, author: user(USER_ID), attachments: [], reactions: [], replyTo: null, sources: [], pimonStatus: null, approval: null, meeting: { ...callRow(), endedAt: null, attendees: [{ userId: OTHER_USER_ID, response: 'PENDING' }] } });
});
afterAll(() => {
  for (const k of ['LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET']) delete process.env[k];
});

describe('starting a call from a chat', () => {
  it('makes a meeting that starts now with everyone in the chat, posts a card and rings them', async () => {
    chat();
    const res = await start();
    expect(res.status).toBe(201);
    const { data } = prismaMock.calendarEntry.create.mock.calls[0][0];
    expect(data).toMatchObject({ organizationId: ORG_ID, createdById: USER_ID, kind: 'MEETING', instant: true, urgent: false, sourceConversationId: CHAT, title: 'Dev Team call' });
    expect(data.attendees.create.map((a: { userId: string }) => a.userId).sort()).toEqual([OTHER_USER_ID, PRIYA].sort());
    expect(prismaMock.message.create.mock.calls[0][0].data).toMatchObject({ kind: 'CALL', meetingId: CALL, authorId: USER_ID, conversationId: CHAT });
    expect(rung()![1].sort()).toEqual([OTHER_USER_ID, PRIYA].sort());
    expect(rung()![3]).toMatchObject({ call: { id: CALL, urgent: false, conversationId: CHAT }, from: { userId: USER_ID, name: 'Olivia' } });
    expect(res.body.call).toMatchObject({ meetingId: CALL, created: true, notRung: [] });
    expect(notify.mock.calls.map((c) => c[0].kind)).toEqual(['call.incoming', 'call.incoming']);
  });

  it('does not ring someone who is busy — it leaves a note in their bell and tells the caller', async () => {
    chat();
    prismaMock.calendarEntry.findMany.mockResolvedValue([busyNow(PRIYA)]);
    const res = await start();
    expect(rung()![1]).toEqual([OTHER_USER_ID]);
    expect(res.body.call.notRung).toEqual([expect.objectContaining({ userId: PRIYA, state: 'busy' })]);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: PRIYA, body: expect.stringContaining('didn’t ring') }));
  });

  it('an urgent call rings everyone, busy or not', async () => {
    chat();
    prismaMock.calendarEntry.findMany.mockResolvedValue([busyNow(PRIYA)]);
    const res = await start({ urgent: true, title: 'Prod is down' });
    expect(rung()![1].sort()).toEqual([OTHER_USER_ID, PRIYA].sort());
    expect(res.body.call).toMatchObject({ title: 'Prod is down', notRung: [] });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: PRIYA, title: 'Urgent call from Olivia' }));
  });

  it('joins the call that is already going instead of starting a second one', async () => {
    chat();
    prismaMock.calendarEntry.findFirst.mockResolvedValue(callRow({ createdById: OTHER_USER_ID, attendees: [{ userId: PRIYA }] }));
    const res = await start();
    expect(res.status).toBe(200);
    expect(res.body.call).toMatchObject({ meetingId: CALL, created: false });
    expect(prismaMock.calendarEntry.create).not.toHaveBeenCalled();
    // The caller joined the team after the call began: they're added so they can enter.
    expect(prismaMock.calendarEntryAttendee.createMany.mock.calls[0][0].data).toEqual([{ organizationId: ORG_ID, entryId: CALL, userId: USER_ID }]);
    expect(rung()).toBeUndefined();
  });

  it('two people pressing Call at once end up in the same call', async () => {
    chat();
    prismaMock.calendarEntry.create.mockRejectedValue(Object.assign(new Error('unique'), { code: 'P2002' }));
    prismaMock.calendarEntry.findFirst.mockResolvedValueOnce(null).mockResolvedValue(callRow({ createdById: OTHER_USER_ID, attendees: [{ userId: USER_ID }, { userId: PRIYA }] }));
    const res = await start();
    expect(res.status).toBe(200);
    expect(res.body.call).toMatchObject({ meetingId: CALL, created: false });
  });

  it('in a meeting’s chat it opens that meeting while its room is open', async () => {
    chat('MEETING');
    prismaMock.calendarEntry.findFirst.mockResolvedValue(callRow({ instant: false, title: 'Sprint planning', meetingStatus: 'SCHEDULED' }));
    const res = await start();
    expect(res.body.call).toMatchObject({ meetingId: CALL, title: 'Sprint planning', created: false });
    expect(prismaMock.calendarEntry.create).not.toHaveBeenCalled();
    expect(rung()![1]).toHaveLength(2);
  });

  it('refuses: not your chat (404), nobody to call, video off, Pimon’s key', async () => {
    prismaMock.conversation.findFirst.mockResolvedValue(null);
    expect((await start()).status).toBe(404);
    chat('GROUP', [USER_ID]);
    expect((await start()).status).toBe(400);
    chat();
    expect((await start({ urgent: 'yes' })).status).toBe(400);
    expect((await request(app).post(`/api/app/chat/conversations/${CHAT}/call`).set(pimonHeaders()).send({})).status).toBe(403);
    delete process.env.LIVEKIT_URL;
    const off = await start();
    expect(off.status).toBe(503);
    expect(off.body.code).toBe('VIDEO_OFF');
    expect(prismaMock.calendarEntry.create).not.toHaveBeenCalled();
  });
});

describe('Pimon starting a call', () => {
  const propose = (payload: object) => request(app).post('/api/app/approvals').set(pimonHeaders()).send({ action: 'call.start', conversationId: CALL, payload });
  beforeEach(() => prismaMock.approvalRequest.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: APPROVAL_ID, status: 'PENDING', createdAt: new Date(), decidedAt: null, resultText: null, resultEntityId: null, ...data })));

  it('proposes it with who is busy; nothing rings until the person confirms', async () => {
    chat();
    prismaMock.calendarEntry.findMany.mockResolvedValue([busyNow(PRIYA)]);
    const res = await propose({ conversationId: CHAT });
    expect(res.status).toBe(201);
    expect(res.body.approval.summary).toBe('Start a call with Raj, Priya');
    expect(res.body.approval.details.join(' ')).toMatch(/⚠ Priya is busy/);
    expect(rung()).toBeUndefined();
    expect(prismaMock.calendarEntry.create).not.toHaveBeenCalled();
  });

  it('needs exactly one of a chat or people, and only chats the person is in', async () => {
    chat();
    expect((await propose({})).status).toBe(400);
    expect((await propose({ conversationId: CHAT, attendeeIds: [PRIYA] })).status).toBe(400);
    prismaMock.conversation.findFirst.mockResolvedValue(null);
    expect((await propose({ conversationId: CHAT })).status).toBe(400);
  });

  it('confirming it starts the call', async () => {
    chat();
    const { hashOf } = require('../../src/services/ApprovalService');
    const payload = { conversationId: CHAT, title: null, urgent: true };
    const row = { id: APPROVAL_ID, organizationId: ORG_ID, requesterId: USER_ID, conversationId: CALL, action: 'call.start', payload, payloadHash: hashOf('call.start', payload), summary: 's', details: [], status: 'PENDING', expiresAt: new Date(Date.now() + 60_000), createdAt: new Date(), decidedAt: null, resultText: null, resultEntityId: null };
    prismaMock.approvalRequest.findFirst.mockResolvedValue(row);
    prismaMock.approvalRequest.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.approvalRequest.update.mockImplementation(async ({ data }: { data: object }) => ({ ...row, ...data }));
    const res = await request(app).post(`/api/app/approvals/${APPROVAL_ID}/approve`).set(sessionHeaders());
    expect(res.status).toBe(200);
    expect(res.body.approval).toMatchObject({ status: 'APPROVED', resultEntityId: CALL });
    expect(rung()![3].call.urgent).toBe(true);
  });
});

it('maintenance closes calls nobody joined', async () => {
  delete process.env.LIVEKIT_URL;
  prismaMock.calendarEntry.findMany.mockResolvedValue([{ ...callRow({ meetingStatus: 'SCHEDULED' }), organizationId: ORG_ID, kind: 'MEETING', attendees: [{ response: 'PENDING', user: user(OTHER_USER_ID) }], guests: [], createdBy: user(USER_ID) }]);
  prismaMock.calendarEntry.updateMany.mockResolvedValue({ count: 1 });
  expect(await closeEmptyMeetings()).toBe(1);
  expect(prismaMock.calendarEntry.findMany.mock.calls[0][0].where).toMatchObject({ instant: true, meetingStatus: 'SCHEDULED' });
  expect(prismaMock.calendarEntry.updateMany.mock.calls[0][0].data.meetingStatus).toBe('ENDED');
});
