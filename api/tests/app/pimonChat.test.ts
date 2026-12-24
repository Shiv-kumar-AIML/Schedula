import request from 'supertest';
import { prismaMock, resetPrismaMock, activeMembership, sessionHeaders, ORG_ID, TEAM_ID, USER_ID, OTHER_USER_ID } from '../prismaMock';

// "@Pimon" in team chat (D47, docs/14).

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));
const emitToUsers = jest.fn();
jest.mock('../../src/realtime/socket', () => ({ emitToUsers: (...args: unknown[]) => emitToUsers(...args) }));
const aiServiceJson = jest.fn();
jest.mock('../../src/services/AiServiceClient', () => ({ ...jest.requireActual('../../src/services/AiServiceClient'), aiServiceJson: (...a: unknown[]) => aiServiceJson(...a) }));

import app from '../../src/index';
import { asksForAction, failStuckPimonReplies, mentionsPimon, questionIn, PIMON_FAILED } from '../../src/services/PimonChatService';

const CHAT = '77777777-7777-4777-8777-777777777777';
const QUESTION = '66666666-6666-4666-8666-666666666666';
const REPLY = '99999999-9999-4999-8999-999999999999';
const APPROVAL = '88888888-8888-4888-8888-888888888888';
const MEETING = '55555555-5555-4555-8555-555555555556';

const user = (id: string, firstName: string) => ({ id, firstName, lastName: '', email: `${firstName}@co.test`, avatarUrl: null, timezone: 'UTC' });
const olivia = user(USER_ID, 'Olivia');
const raj = user(OTHER_USER_ID, 'Raj');

const row = (over: Record<string, unknown> = {}) => ({
  id: QUESTION, conversationId: CHAT, kind: 'TEXT', body: 'x', pimonStatus: null, sources: [], approval: null, meeting: null, createdAt: new Date(), editedAt: null, deletedAt: null, author: olivia, attachments: [], reactions: [], replyTo: null,
  conversation: { id: CHAT, organizationId: ORG_ID, kind: 'TEAM', teamId: TEAM_ID, title: null },
  ...over,
});
const send = (body: string, extra: object = {}) => request(app).post(`/api/app/chat/conversations/${CHAT}/messages`).set(sessionHeaders()).send({ body, ...extra });
/** The answer is written in the background after the request returns. */
const answered = async () => {
  for (let i = 0; i < 100 && !prismaMock.message.updateMany.mock.calls.length; i++) await new Promise((r) => setTimeout(r, 5));
  return prismaMock.message.updateMany.mock.calls[0]?.[0].data;
};
const inChat = (kind: 'TEAM' | 'MEETING') => {
  prismaMock.conversation.findFirst.mockResolvedValue({ id: CHAT, organizationId: ORG_ID, kind, teamId: kind === 'TEAM' ? TEAM_ID : null, title: kind === 'TEAM' ? null : 'Design review' });
};

beforeEach(() => {
  resetPrismaMock();
  emitToUsers.mockReset();
  aiServiceJson.mockReset();
  prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership('MEMBER'));
  prismaMock.organizationMembership.findMany.mockResolvedValue([{ userId: USER_ID }, { userId: OTHER_USER_ID }]);
  prismaMock.teamMembership.findUnique.mockResolvedValue({ id: 'tm' });
  prismaMock.teamMembership.findMany.mockResolvedValue([{ userId: USER_ID }, { userId: OTHER_USER_ID }]);
  prismaMock.conversationMember.findMany.mockResolvedValue([{ userId: USER_ID }, { userId: OTHER_USER_ID }]);
  prismaMock.conversationMember.findUnique.mockResolvedValue({ leftAt: null });
  prismaMock.team.findUnique.mockResolvedValue({ name: 'Dev Team' });
  prismaMock.user.findUnique.mockResolvedValue(olivia);
  prismaMock.user.findMany.mockResolvedValue([olivia, raj]);
  prismaMock.calendarEntry.findFirst.mockResolvedValue(null);
  prismaMock.message.count.mockResolvedValue(0);
  prismaMock.message.updateMany.mockResolvedValue({ count: 1 });
  prismaMock.message.findFirst.mockResolvedValue(null);
  prismaMock.message.create.mockImplementation(async ({ data }: { data: { kind?: string } }) => ({ id: data.kind === 'PIMON' ? REPLY : QUESTION, createdAt: new Date() }));
  prismaMock.message.findUniqueOrThrow.mockImplementation(async (args: { where: { id: string } }) =>
    args.where.id === REPLY ? row({ id: REPLY, kind: 'PIMON', pimonStatus: 'PENDING', body: '' }) : row({ body: prismaMock.message.create.mock.calls[0][0].data.body }),
  );
  inChat('TEAM');
});

describe('who Pimon listens to', () => {
  it('a whole-word @Pimon in any case, not an email or a longer word', () => {
    for (const yes of ['@pimon hi', 'Hey @Pimon, call everyone', '(@PIMON)', 'ok\n@pimon?']) expect(mentionsPimon(yes)).toBe(true);
    for (const no of ['pimon hi', 'me@pimon.com', '@pimonster', '@pimon_x', '', null, 5]) expect(mentionsPimon(no)).toBe(false);
    expect(questionIn('Hey @Pimon,  find a time')).toBe('Hey , find a time');
    expect(questionIn('@Pimon, call Raj')).toBe('call Raj');
  });

  it('tells a request to act from a question about the meeting (English and Hinglish)', () => {
    for (const yes of ['call everyone now', 'schedule a review', 'who is free at 5?', 'sab ko bulao', 'emergency hai', 'kal 5 baje meeting rakho', 'give raj a task']) expect(asksForAction(yes)).toBe(true);
    for (const no of ['what is the budget in the plan?', 'summarise the document', 'who owns the rollout?']) expect(asksForAction(no)).toBe(false);
  });

  it('an ordinary message reaches nobody but the chat', async () => {
    expect((await send('hello team')).status).toBe(201);
    expect(prismaMock.message.create).toHaveBeenCalledTimes(1);
    expect(aiServiceJson).not.toHaveBeenCalled();
  });
});

describe('answering in a chat', () => {
  it('shows it is thinking at once, then answers as the person who asked, with the chat as context', async () => {
    prismaMock.message.findMany.mockResolvedValue([{ kind: 'PIMON', body: 'Earlier answer', author: olivia }, { kind: 'TEXT', body: 'We need to talk about the release', author: raj }]);
    prismaMock.approvalRequest.findFirst.mockResolvedValue({ id: APPROVAL });
    aiServiceJson.mockResolvedValue({ reply: 'Ready for your OK.', approval_ids: [APPROVAL], failed: false });
    const res = await send('@Pimon call everyone about the release');
    expect(res.status).toBe(201);
    expect(prismaMock.message.create.mock.calls[1][0].data).toMatchObject({ kind: 'PIMON', pimonStatus: 'PENDING', authorId: USER_ID, replyToId: QUESTION });
    expect(await answered()).toMatchObject({ body: 'Ready for your OK.', pimonStatus: 'ANSWERED', approvalId: APPROVAL });
    const [actor, path, init] = aiServiceJson.mock.calls[0];
    expect(actor).toMatchObject({ id: USER_ID, organizationId: ORG_ID });
    expect(path).toBe('/internal/chat/reply');
    expect(init.body).toMatchObject({
      content: 'call everyone about the release',
      chat: { id: CHAT, kind: 'TEAM', title: 'Dev Team', people: [{ id: USER_ID, name: 'Olivia', is_asker: true }, { id: OTHER_USER_ID, name: 'Raj', is_asker: false }], messages: [{ author: 'Raj', text: 'We need to talk about the release' }, { author: 'Pimon', text: 'Earlier answer' }] },
    });
    expect(JSON.stringify(init.body)).not.toMatch(/organizationId|userId|user_id/);
    // Only the asker's own proposal can be attached.
    expect(prismaMock.approvalRequest.findFirst.mock.calls[0][0].where).toMatchObject({ requesterId: USER_ID, organizationId: ORG_ID });
  });

  it('greets without calling the model', async () => {
    await send('@pimon hi');
    expect((await answered()).body).toMatch(/^Hi Olivia!/);
    expect(aiServiceJson).not.toHaveBeenCalled();
  });

  it('says so when it could not answer; the message itself was sent', async () => {
    aiServiceJson.mockRejectedValue(new Error('down'));
    expect((await send('@pimon who is free tomorrow')).status).toBe(201);
    expect(await answered()).toMatchObject({ body: PIMON_FAILED, pimonStatus: 'FAILED' });
  });

  it('a reply to one of Pimon’s messages needs no mention', async () => {
    prismaMock.message.findFirst.mockResolvedValue({ id: REPLY, kind: 'PIMON', body: 'Which time?', author: olivia });
    aiServiceJson.mockResolvedValue({ reply: 'ok', approval_ids: [], failed: false });
    await send('the first one', { replyToId: REPLY });
    await answered();
    expect(aiServiceJson.mock.calls[0][2].body.chat.reply_to).toEqual({ author: 'Pimon', text: 'Which time?' });
  });

  it('answers three at a time per chat', async () => {
    prismaMock.message.count.mockResolvedValue(3);
    await send('@pimon who is free tomorrow');
    expect(prismaMock.message.create.mock.calls[1][0].data).toMatchObject({ kind: 'PIMON', pimonStatus: 'FAILED', body: expect.stringContaining('still answering 3') });
    expect(aiServiceJson).not.toHaveBeenCalled();
  });
});

describe('in a meeting’s chat', () => {
  const meeting = { id: MEETING, organizationId: ORG_ID, createdById: USER_ID, kind: 'MEETING', title: 'Design review', agenda: 'Budget', notes: null, location: null, allDay: false, startAt: new Date(), endAt: new Date(Date.now() + 1e6), meetingStatus: 'LIVE', instant: false, sourceConversationId: null, conversationId: CHAT, createdBy: olivia, attendees: [{ response: 'ACCEPTED', user: raj }], guests: [] };
  beforeEach(() => {
    inChat('MEETING');
    prismaMock.calendarEntry.findFirst.mockResolvedValue(meeting);
    prismaMock.meetingDocument.count.mockResolvedValue(1);
    prismaMock.meetingDocumentChunk.count.mockResolvedValue(0);
    prismaMock.organization.findUnique.mockResolvedValue({ name: 'Co', timezone: 'UTC' });
  });
  const reply = (over: object) =>
    aiServiceJson.mockImplementation(async (_a: unknown, path: string) =>
      path === '/internal/meetings/query' ? { terms: ['budget'], embedding: null, embeddingModel: null } : path === '/internal/chat/reply' ? { reply: 'From the agent', approval_ids: [], failed: false } : { answer: 'The budget is on the agenda [1].', cited: [1], found: true, model: 'm', ...over },
    );

  it('answers a question from the meeting, with where it found it', async () => {
    reply({});
    await send('@pimon what is on the agenda?');
    expect(await answered()).toMatchObject({ body: 'The budget is on the agenda [1].', sources: [expect.objectContaining({ n: 1, kind: 'meeting', meetingId: MEETING })] });
  });

  it('a request goes to the agent, and so does a people question the meeting can’t answer', async () => {
    reply({});
    await send('@pimon book a follow-up tomorrow at 5');
    expect((await answered()).body).toBe('From the agent');
    expect(aiServiceJson.mock.calls.map((c) => c[1])).toEqual(['/internal/chat/reply']);
    prismaMock.message.updateMany.mockClear();
    reply({ found: false, cited: [], answer: 'The meeting doesn’t say.' });
    await send('@pimon who leads the platform team?');
    expect((await answered()).body).toBe('From the agent');
  });
});

describe('Pimon’s messages', () => {
  it('can’t be edited, even by the person who asked', async () => {
    prismaMock.message.findFirst.mockResolvedValue({ id: REPLY, conversationId: CHAT, authorId: USER_ID, kind: 'PIMON', deletedAt: null });
    expect((await request(app).patch(`/api/app/chat/messages/${REPLY}`).set(sessionHeaders()).send({ body: 'I said yes' })).status).toBe(403);
    expect(prismaMock.message.update).not.toHaveBeenCalled();
  });

  it('a reply stuck after a restart is marked failed', async () => {
    prismaMock.message.findMany.mockResolvedValue([{ id: REPLY, organizationId: ORG_ID, conversationId: CHAT }]);
    expect(await failStuckPimonReplies()).toBe(1);
    expect(prismaMock.message.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: REPLY, pimonStatus: 'PENDING' }, data: { pimonStatus: 'FAILED' } });
  });
});
