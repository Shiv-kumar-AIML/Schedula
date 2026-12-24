import request from 'supertest';
import { createHash } from 'node:crypto';
import { AccessToken } from 'livekit-server-sdk';
import { prismaMock, resetPrismaMock, activeMembership, sessionHeaders, pimonHeaders, USER_ID, OTHER_USER_ID } from '../prismaMock';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));
const emitToUsers = jest.fn();
jest.mock('../../src/realtime/socket', () => ({ emitToUsers: (...args: unknown[]) => emitToUsers(...args) }));
const notify = jest.fn();
jest.mock('../../src/services/NotificationService', () => ({
  ...jest.requireActual('../../src/services/NotificationService'),
  notify: (...args: unknown[]) => notify(...args),
}));
const deleteRoom = jest.fn();
const createRoom = jest.fn();
const removeParticipant = jest.fn();
jest.mock('livekit-server-sdk', () => {
  const actual = jest.requireActual('livekit-server-sdk');
  return { ...actual, RoomServiceClient: jest.fn().mockImplementation(() => ({ deleteRoom: (...a: unknown[]) => deleteRoom(...a), createRoom: (...a: unknown[]) => createRoom(...a), removeParticipant: (...a: unknown[]) => removeParticipant(...a) })) };
});

import app from '../../src/index';

const ID = '66666666-6666-4666-8666-666666666666';
const KEY = 'testkey';
const SECRET = 'test-livekit-secret-that-is-long-enough-0001';

const person = (id: string, firstName: string) => ({ id, firstName, lastName: null, avatarUrl: null });

const meeting = (overrides: Record<string, unknown> = {}) => ({
  id: ID,
  organizationId: 'org',
  createdById: USER_ID,
  kind: 'MEETING',
  title: 'Design review',
  notes: null,
  agenda: null,
  location: null,
  allDay: false,
  startAt: new Date(Date.now() + 5 * 60_000),
  endAt: new Date(Date.now() + 35 * 60_000),
  meetingStatus: 'SCHEDULED',
  startedAt: null,
  endedAt: null,
  conversationId: 'conv-1',
  createdBy: person(USER_ID, 'Olivia'),
  attendees: [{ response: 'PENDING', respondedAt: null, user: person(OTHER_USER_ID, 'Raj') }],
  guests: [],
  ...overrides,
});

const asRaj = () => sessionHeaders({ Cookie: sessionHeaders().Cookie.replace(/skedula_access_token=[^;]+/, `skedula_access_token=${require('../../src/utils/sessionToken').signAccessToken({ sub: OTHER_USER_ID, org: require('../prismaMock').ORG_ID })}`) });

beforeEach(() => {
  resetPrismaMock();
  emitToUsers.mockReset();
  notify.mockReset();
  deleteRoom.mockReset().mockResolvedValue(undefined);
  createRoom.mockReset().mockResolvedValue({});
  removeParticipant.mockReset().mockResolvedValue(undefined);
  prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership('MEMBER'));
  prismaMock.conversationMember.findMany.mockResolvedValue([{ userId: USER_ID, leftAt: null }, { userId: OTHER_USER_ID, leftAt: null }]);
  prismaMock.conversation.updateMany.mockResolvedValue({ count: 0 });
  process.env.LIVEKIT_URL = 'ws://localhost:7880';
  process.env.LIVEKIT_API_KEY = KEY;
  process.env.LIVEKIT_API_SECRET = SECRET;
});

afterAll(() => {
  delete process.env.LIVEKIT_URL;
  delete process.env.LIVEKIT_API_KEY;
  delete process.env.LIVEKIT_API_SECRET;
});

describe('seeing meetings', () => {
  it('lists only meetings I organise or attend, in my company', async () => {
    prismaMock.calendarEntry.findMany.mockResolvedValue([meeting()]);
    const res = await request(app).get('/api/app/meetings?when=upcoming').set(sessionHeaders());
    expect(res.status).toBe(200);
    const { where } = prismaMock.calendarEntry.findMany.mock.calls[0][0];
    expect(where).toMatchObject({ organizationId: expect.any(String), kind: 'MEETING' });
    expect(JSON.stringify(where.AND[0])).toContain(USER_ID);
    expect(res.body.meetings[0]).toMatchObject({ id: ID, isOrganizer: true, myResponse: 'ACCEPTED', attendeeCount: 2, canJoin: true });
  });

  it('rejects a bad filter and a bad id', async () => {
    expect((await request(app).get('/api/app/meetings?when=soon').set(sessionHeaders())).status).toBe(400);
    expect((await request(app).get('/api/app/meetings/not-a-uuid').set(sessionHeaders())).status).toBe(400);
  });

  it('a meeting I am not in reads as 404', async () => {
    prismaMock.calendarEntry.findFirst.mockResolvedValue(null);
    expect((await request(app).get(`/api/app/meetings/${ID}`).set(sessionHeaders())).status).toBe(404);
  });

  it('Pimon can read but not change meetings', async () => {
    prismaMock.calendarEntry.findMany.mockResolvedValue([]);
    expect((await request(app).get('/api/app/meetings').set(pimonHeaders())).status).toBe(200);
    expect((await request(app).post(`/api/app/meetings/${ID}/rsvp`).set(pimonHeaders()).send({ response: 'ACCEPTED' })).status).toBe(403);
    expect((await request(app).post(`/api/app/meetings/${ID}/join`).set(pimonHeaders())).status).toBe(403);
  });
});

describe('RSVP and agenda', () => {
  it('an attendee answers; the organiser is told once', async () => {
    prismaMock.calendarEntry.findFirst.mockResolvedValueOnce(meeting()).mockResolvedValueOnce(meeting({ attendees: [{ response: 'ACCEPTED', respondedAt: new Date(), user: person(OTHER_USER_ID, 'Raj') }] }));
    const res = await request(app).post(`/api/app/meetings/${ID}/rsvp`).set(asRaj()).send({ response: 'ACCEPTED' });
    expect(res.status).toBe(200);
    expect(prismaMock.calendarEntryAttendee.update.mock.calls[0][0]).toMatchObject({ where: { entryId_userId: { entryId: ID, userId: OTHER_USER_ID } }, data: { response: 'ACCEPTED' } });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: USER_ID, kind: 'meeting.rsvp', title: 'Raj is coming to Design review' }));
    expect(res.body.meeting.myResponse).toBe('ACCEPTED');
  });

  it('the organiser cannot RSVP, and PENDING is not an answer', async () => {
    prismaMock.calendarEntry.findFirst.mockResolvedValue(meeting());
    expect((await request(app).post(`/api/app/meetings/${ID}/rsvp`).set(sessionHeaders()).send({ response: 'ACCEPTED' })).status).toBe(400);
    expect((await request(app).post(`/api/app/meetings/${ID}/rsvp`).set(asRaj()).send({ response: 'PENDING' })).status).toBe(400);
  });

  it('only the organiser sets the agenda', async () => {
    prismaMock.calendarEntry.findFirst.mockResolvedValue(meeting());
    const denied = await request(app).put(`/api/app/meetings/${ID}/agenda`).set(asRaj()).send({ agenda: 'x' });
    expect(denied.status).toBe(403);
    prismaMock.calendarEntry.update.mockResolvedValue(meeting({ agenda: '1. Roadmap' }));
    const ok = await request(app).put(`/api/app/meetings/${ID}/agenda`).set(sessionHeaders()).send({ agenda: '1. Roadmap' });
    expect(ok.status).toBe(200);
    expect(ok.body.meeting.agenda).toBe('1. Roadmap');
    expect(emitToUsers).toHaveBeenCalledWith('org', [USER_ID, OTHER_USER_ID], 'meeting:changed', { id: ID });
  });
});

describe('the video room', () => {
  it('says so when video is not set up', async () => {
    delete process.env.LIVEKIT_URL;
    const res = await request(app).post(`/api/app/meetings/${ID}/join`).set(sessionHeaders());
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('VIDEO_OFF');
  });

  it('stays closed until 15 minutes before the start', async () => {
    prismaMock.calendarEntry.findFirst.mockResolvedValue(meeting({ startAt: new Date(Date.now() + 60 * 60_000), endAt: new Date(Date.now() + 90 * 60_000) }));
    const res = await request(app).post(`/api/app/meetings/${ID}/join`).set(sessionHeaders());
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('NOT_OPEN');
  });

  it('gives an attendee a ticket for this room only; the first one in starts it', async () => {
    prismaMock.calendarEntry.findFirst.mockResolvedValue(meeting());
    prismaMock.calendarEntry.updateMany.mockResolvedValue({ count: 1 });
    const res = await request(app).post(`/api/app/meetings/${ID}/join`).set(asRaj());
    expect(res.status).toBe(200);
    const claims = JSON.parse(Buffer.from(res.body.token.split('.')[1], 'base64url').toString());
    expect(claims).toMatchObject({ iss: KEY, sub: OTHER_USER_ID, name: 'Raj', video: { room: `skedula-${ID}`, roomJoin: true } });
    expect(claims.exp - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(600); // only long enough to connect
    expect(createRoom).toHaveBeenCalledWith(expect.objectContaining({ name: `skedula-${ID}` })); // made by us, never by a ticket
    expect(res.body).toMatchObject({ url: 'ws://localhost:7880', room: `skedula-${ID}`, conversationId: 'conv-1' });
    expect(prismaMock.calendarEntry.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: ID, meetingStatus: 'SCHEDULED' }, data: { meetingStatus: 'LIVE' } });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: USER_ID, kind: 'meeting.started' }));
  });

  it('says so when the video server is down, and starts nothing', async () => {
    prismaMock.calendarEntry.findFirst.mockResolvedValue(meeting());
    createRoom.mockRejectedValue(new Error('down'));
    const res = await request(app).post(`/api/app/meetings/${ID}/join`).set(asRaj());
    expect(res.status).toBe(503);
    expect(prismaMock.calendarEntry.updateMany).not.toHaveBeenCalled();
  });

  it('joining a live meeting does not announce it again', async () => {
    prismaMock.calendarEntry.findFirst.mockResolvedValue(meeting({ meetingStatus: 'LIVE', startedAt: new Date() }));
    prismaMock.calendarEntry.updateMany.mockResolvedValue({ count: 0 });
    expect((await request(app).post(`/api/app/meetings/${ID}/join`).set(asRaj())).status).toBe(200);
    expect(notify).not.toHaveBeenCalled();
  });

  it('only the organiser ends it, which closes the room', async () => {
    prismaMock.calendarEntry.findFirst.mockResolvedValue(meeting({ meetingStatus: 'LIVE', startedAt: new Date() }));
    expect((await request(app).post(`/api/app/meetings/${ID}/end`).set(asRaj())).status).toBe(403);
    expect(deleteRoom).not.toHaveBeenCalled();
    prismaMock.calendarEntry.updateMany.mockResolvedValue({ count: 1 });
    const res = await request(app).post(`/api/app/meetings/${ID}/end`).set(sessionHeaders());
    expect(res.status).toBe(200);
    expect(prismaMock.calendarEntry.updateMany.mock.calls[0][0].data).toMatchObject({ meetingStatus: 'ENDED' });
    expect(deleteRoom).toHaveBeenCalledWith(`skedula-${ID}`);
  });
});

describe('LiveKit webhook', () => {
  const signed = async (body: string, secret = SECRET) => {
    const t = new AccessToken(KEY, secret);
    t.sha256 = createHash('sha256').update(body).digest('base64');
    return t.toJwt();
  };
  const send = (body: string, auth: string) => request(app).post('/api/livekit/webhook').set('Content-Type', 'application/webhook+json').set('Authorization', auth).send(body);

  it('refuses a forged call', async () => {
    const body = JSON.stringify({ event: 'room_finished', room: { name: `skedula-${ID}` } });
    expect((await send(body, await signed(body, 'not-the-secret-not-the-secret-0001'))).status).toBe(401);
    expect(prismaMock.calendarEntry.updateMany).not.toHaveBeenCalled();
  });

  it('removes anyone who joins without still being allowed (a ticket from before their removal)', async () => {
    const joined = (identity: string) => JSON.stringify({ event: 'participant_joined', room: { name: `skedula-${ID}` }, participant: { identity } });
    prismaMock.meetingGuest.findFirst.mockResolvedValue(null); // removed guest
    let body = joined('guest:88888888-8888-4888-8888-888888888888');
    expect((await send(body, await signed(body))).status).toBe(200);
    expect(removeParticipant).toHaveBeenCalledWith(`skedula-${ID}`, 'guest:88888888-8888-4888-8888-888888888888');
    removeParticipant.mockClear();
    prismaMock.calendarEntry.findFirst.mockResolvedValue(null); // taken off the invite
    body = joined(OTHER_USER_ID);
    expect((await send(body, await signed(body))).status).toBe(200);
    expect(removeParticipant).toHaveBeenCalledWith(`skedula-${ID}`, OTHER_USER_ID);
    removeParticipant.mockClear();
    prismaMock.calendarEntry.findFirst.mockResolvedValue({ organizationId: 'org' }); // still invited and active
    prismaMock.organizationMembership.findUnique.mockResolvedValue({ isActive: true });
    body = joined(OTHER_USER_ID);
    expect((await send(body, await signed(body))).status).toBe(200);
    expect(removeParticipant).not.toHaveBeenCalled();
  });

  it('ends a live meeting when its room closes after the scheduled end', async () => {
    prismaMock.calendarEntry.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.calendarEntry.findUnique.mockResolvedValue(meeting({ meetingStatus: 'LIVE', startAt: new Date(Date.now() - 40 * 60_000), endAt: new Date(Date.now() - 5 * 60_000) }));
    const body = JSON.stringify({ event: 'room_finished', room: { name: `skedula-${ID}` } });
    expect((await send(body, await signed(body))).status).toBe(200);
    expect(prismaMock.calendarEntry.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: ID, meetingStatus: { not: 'ENDED' } }, data: { meetingStatus: 'ENDED', endedAt: expect.any(Date) } });
    expect(prismaMock.calendarEntry.updateMany.mock.calls[0][0].data.endAt).toBeUndefined(); // a planned meeting keeps its time
    expect(prismaMock.calendarEntry.updateMany).toHaveBeenCalledTimes(1);
    expect(emitToUsers).toHaveBeenCalledWith('org', expect.any(Array), 'meeting:changed', { id: ID, status: 'ENDED' });
  });

  it('a room that empties before the scheduled end (e.g. a failed connection) does NOT end the meeting', async () => {
    prismaMock.calendarEntry.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.calendarEntry.findUnique.mockResolvedValue(meeting({ meetingStatus: 'LIVE' }));
    const body = JSON.stringify({ event: 'room_finished', room: { name: `skedula-${ID}` } });
    expect((await send(body, await signed(body))).status).toBe(200);
    expect(prismaMock.calendarEntry.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: ID, meetingStatus: 'LIVE' }, data: { meetingStatus: 'SCHEDULED' } });
    expect(prismaMock.calendarEntry.updateMany).toHaveBeenCalledTimes(1);
    expect(emitToUsers).toHaveBeenCalledWith('org', expect.any(Array), 'meeting:changed', { id: ID, status: 'SCHEDULED' });
  });
});

describe('calls (D46): a meeting that starts now', () => {
  const call = (over: Record<string, unknown> = {}) => meeting({ instant: true, urgent: false, sourceConversationId: 'chat-1', conversationId: null, meetingStatus: 'LIVE', startedAt: new Date(Date.now() - 60_000), ...over });
  const roomFinished = async () => {
    const body = JSON.stringify({ event: 'room_finished', room: { name: `skedula-${ID}` } });
    const t = new AccessToken(KEY, SECRET);
    t.sha256 = createHash('sha256').update(body).digest('base64');
    return request(app).post('/api/livekit/webhook').set('Content-Type', 'application/webhook+json').set('Authorization', await t.toJwt()).send(body);
  };

  it('is over as soon as its room is empty, and its real length is kept', async () => {
    prismaMock.calendarEntry.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.calendarEntry.findUnique.mockResolvedValue(call({ startAt: new Date(Date.now() - 10 * 60_000), endAt: new Date(Date.now() + 20 * 60_000) }));
    expect((await roomFinished()).status).toBe(200);
    const { data } = prismaMock.calendarEntry.updateMany.mock.calls[0][0];
    expect(data.meetingStatus).toBe('ENDED');
    expect(Math.abs(data.endAt.getTime() - Date.now())).toBeLessThan(5000);
  });

  it('keeps talking in the chat it came from; someone who can’t read that chat gets the meeting’s own', async () => {
    prismaMock.calendarEntry.findFirst.mockResolvedValue(call());
    prismaMock.calendarEntry.updateMany.mockResolvedValue({ count: 0 });
    prismaMock.conversation.findFirst.mockResolvedValue({ id: 'chat-1', organizationId: 'org', kind: 'GROUP', teamId: null, title: 'x' });
    prismaMock.conversationMember.findUnique.mockResolvedValue({ leftAt: null });
    expect((await request(app).post(`/api/app/meetings/${ID}/join`).set(asRaj())).body.conversationId).toBe('chat-1');
    prismaMock.conversationMember.findUnique.mockResolvedValue(null);
    prismaMock.calendarEntry.findFirst.mockResolvedValue(call({ conversationId: 'conv-1' }));
    expect((await request(app).post(`/api/app/meetings/${ID}/join`).set(asRaj())).body.conversationId).toBe('conv-1');
  });

  it('joining answers the invite and stops the ringing on the person’s other screens, without announcing a start', async () => {
    prismaMock.calendarEntry.findFirst.mockResolvedValue(call({ meetingStatus: 'SCHEDULED', startedAt: null, conversationId: 'conv-1', sourceConversationId: null }));
    prismaMock.calendarEntry.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.calendarEntryAttendee.updateMany.mockResolvedValue({ count: 1 });
    expect((await request(app).post(`/api/app/meetings/${ID}/join`).set(asRaj())).status).toBe(200);
    expect(prismaMock.calendarEntryAttendee.updateMany.mock.calls[0][0]).toMatchObject({ where: { entryId: ID, userId: OTHER_USER_ID }, data: { response: 'ACCEPTED' } });
    expect(emitToUsers).toHaveBeenCalledWith('org', [OTHER_USER_ID], 'call:stopped', { id: ID });
    expect(notify).not.toHaveBeenCalled();
  });

  it('turning it down tells the caller and stops the ringing', async () => {
    prismaMock.calendarEntry.findFirst.mockResolvedValueOnce(call()).mockResolvedValue(call({ attendees: [{ response: 'DECLINED', respondedAt: null, user: person(OTHER_USER_ID, 'Raj') }] }));
    const res = await request(app).post(`/api/app/meetings/${ID}/rsvp`).set(asRaj()).send({ response: 'DECLINED' });
    expect(res.status).toBe(200);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: USER_ID, title: 'Raj can’t take your call right now' }));
    expect(emitToUsers).toHaveBeenCalledWith('org', [OTHER_USER_ID], 'call:stopped', { id: ID });
  });
});

describe('guests from outside the company (D43)', () => {
  const GUEST = '88888888-8888-4888-8888-888888888888';
  const add = (body: object, headers = sessionHeaders()) => request(app).post(`/api/app/meetings/${ID}/guests`).set(headers).send(body);

  it('the organiser invites a guest and sees their link once; only its hash is kept', async () => {
    prismaMock.calendarEntry.findFirst.mockResolvedValue(meeting());
    prismaMock.meetingGuest.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: GUEST, name: data.name, email: data.email }));
    const res = await add({ name: '  Asha Client ', email: 'Asha@Client.example ' });
    expect(res.status).toBe(201);
    const raw = res.body.link.split('/join/')[1];
    expect(raw).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const { data } = prismaMock.meetingGuest.create.mock.calls[0][0];
    expect(data).toMatchObject({ name: 'Asha Client', email: 'asha@client.example', entryId: ID, invitedById: USER_ID });
    expect(data.tokenHash).toBe(createHash('sha256').update(raw).digest('hex'));
    expect(JSON.stringify(prismaMock.auditEvent.create.mock.calls)).not.toContain(raw);
  });

  it('only the organiser invites; a bad email or a finished meeting is refused', async () => {
    prismaMock.calendarEntry.findFirst.mockResolvedValue(meeting());
    expect((await add({ name: 'X' }, asRaj())).status).toBe(403);
    expect((await add({ name: 'X', email: 'nope' })).status).toBe(400);
    expect((await add({ name: '' })).status).toBe(400);
    expect((await add({ name: 'X', organizationId: 'o' })).status).toBe(400);
    prismaMock.calendarEntry.findFirst.mockResolvedValue(meeting({ meetingStatus: 'ENDED', endedAt: new Date() }));
    expect((await add({ name: 'X' })).status).toBe(409);
    expect(prismaMock.meetingGuest.create).not.toHaveBeenCalled();
  });

  it('removing a guest stops the link and takes them out of the room', async () => {
    prismaMock.calendarEntry.findFirst.mockResolvedValue(meeting());
    prismaMock.meetingGuest.findFirst.mockResolvedValue({ id: GUEST, revokedAt: null });
    prismaMock.meetingGuest.updateMany.mockResolvedValue({ count: 1 });
    const res = await request(app).delete(`/api/app/meetings/${ID}/guests/${GUEST}`).set(sessionHeaders());
    expect(res.status).toBe(204);
    expect(prismaMock.meetingGuest.findFirst.mock.calls[0][0].where).toMatchObject({ id: GUEST, entryId: ID });
    expect(prismaMock.meetingGuest.updateMany.mock.calls[0][0].where).toMatchObject({ id: GUEST, revokedAt: null });
    expect(removeParticipant).toHaveBeenCalledWith(`skedula-${ID}`, `guest:${GUEST}`);
    // Already removed: still kicked again, no error.
    removeParticipant.mockClear();
    prismaMock.meetingGuest.findFirst.mockResolvedValue({ id: GUEST, revokedAt: new Date() });
    expect((await request(app).delete(`/api/app/meetings/${ID}/guests/${GUEST}`).set(sessionHeaders())).status).toBe(204);
    expect(removeParticipant).toHaveBeenCalledWith(`skedula-${ID}`, `guest:${GUEST}`);
    prismaMock.meetingGuest.findFirst.mockResolvedValue(null);
    expect((await request(app).delete(`/api/app/meetings/${ID}/guests/${GUEST}`).set(sessionHeaders())).status).toBe(404);
  });

  it('attendees see guests by name; only the organiser sees their email', async () => {
    const m = meeting({ guests: [{ id: GUEST, name: 'Asha', email: 'asha@client.example', lastJoinedAt: null }] });
    prismaMock.calendarEntry.findFirst.mockResolvedValue(m);
    const asOrganiser = await request(app).get(`/api/app/meetings/${ID}`).set(sessionHeaders());
    expect(asOrganiser.body.meeting.guests).toEqual([{ id: GUEST, name: 'Asha', email: 'asha@client.example', joined: false }]);
    const asAttendee = await request(app).get(`/api/app/meetings/${ID}`).set(asRaj());
    expect(asAttendee.body.meeting.guests).toEqual([{ id: GUEST, name: 'Asha' }]);
  });

  describe('the public link', () => {
    const TOKEN = 'a'.repeat(43);
    const row = (entry: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
      id: GUEST,
      name: 'Asha',
      email: 'asha@client.example',
      revokedAt: null,
      ...extra,
      entry: { id: ID, title: 'Design review', kind: 'MEETING', allDay: false, startAt: new Date(Date.now() - 60_000), endAt: new Date(Date.now() + 30 * 60_000), meetingStatus: 'SCHEDULED', createdBy: person(USER_ID, 'Olivia'), organization: { name: 'Co' }, ...entry },
    });
    const view = (t = TOKEN) => request(app).get(`/api/app/guest/${t}`);
    const join = (t = TOKEN) => request(app).post(`/api/app/guest/${t}/join`).set({ Cookie: 'XSRF-TOKEN=c', 'X-XSRF-TOKEN': 'c' });

    it('needs no session, finds the guest by the hash, and shows only what the guest needs', async () => {
      prismaMock.meetingGuest.findUnique.mockResolvedValue(row());
      const res = await view();
      expect(res.status).toBe(200);
      expect(prismaMock.meetingGuest.findUnique.mock.calls[0][0].where).toEqual({ tokenHash: createHash('sha256').update(TOKEN).digest('hex') });
      expect(res.body).toMatchObject({ guestName: 'Asha', title: 'Design review', organizer: 'Olivia', company: 'Co', canJoin: false });
      expect(JSON.stringify(res.body)).not.toMatch(/asha@|"id"/);
    });

    it('an unknown, malformed or removed link is 404; a finished meeting is 410', async () => {
      prismaMock.meetingGuest.findUnique.mockResolvedValue(null);
      expect((await view()).status).toBe(404);
      expect((await view('short')).status).toBe(404);
      prismaMock.meetingGuest.findUnique.mockResolvedValue(row({}, { revokedAt: new Date() }));
      expect((await view()).status).toBe(404);
      prismaMock.meetingGuest.findUnique.mockResolvedValue(row({ meetingStatus: 'ENDED' }));
      expect((await view()).status).toBe(410);
      expect((await join()).status).toBe(410);
    });

    it('a guest waits until someone from the company has started the meeting', async () => {
      prismaMock.meetingGuest.findUnique.mockResolvedValue(row());
      const res = await join();
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('WAITING');
    });

    it('then gets a ticket for this room only, as a named guest, with no data channel', async () => {
      prismaMock.meetingGuest.findUnique.mockResolvedValue(row({ meetingStatus: 'LIVE' }));
      const res = await join();
      expect(res.status).toBe(200);
      const claims = JSON.parse(Buffer.from(res.body.token.split('.')[1], 'base64url').toString());
      expect(claims).toMatchObject({ sub: `guest:${GUEST}`, name: 'Asha (guest)', video: { room: `skedula-${ID}`, roomJoin: true, canPublishData: false } });
      expect(claims.exp - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(600);
      expect(prismaMock.calendarEntry.updateMany).not.toHaveBeenCalled(); // a guest never starts or changes the meeting
    });
  });
});
