import { Readable } from 'stream';
import request from 'supertest';
import { prismaMock, resetPrismaMock, activeMembership, sessionHeaders, OTHER_USER_ID, ORG_ID, TEAM_ID, USER_ID } from '../prismaMock';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));
// Nothing touches disk: uploads and downloads go through these stand-ins.
jest.mock('../../src/services/StorageService', () => ({
  newStorageKey: jest.fn((organizationId: string) => `${organizationId}/test-key`),
  putFile: jest.fn(),
  openFile: jest.fn(),
  deleteFile: jest.fn(),
}));

import app from '../../src/index';
import { openFile, putFile } from '../../src/services/StorageService';

const CONVERSATION_ID = '77777777-7777-4777-8777-777777777777';
const MESSAGE_ID = '88888888-8888-4888-8888-888888888888';
const ATTACHMENT_ID = '99999999-9999-4999-8999-999999999999';
const THIRD_USER_ID = '33333333-3333-4333-8333-333333333333';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

const asRole = (role: string) => prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership(role));

const conversation = (kind: 'TEAM' | 'DIRECT' | 'GROUP', over: Record<string, unknown> = {}) => ({
  id: CONVERSATION_ID,
  organizationId: ORG_ID,
  kind,
  teamId: kind === 'TEAM' ? TEAM_ID : null,
  title: kind === 'GROUP' ? 'Launch crew' : null,
  ...over,
});

/** The caller can access a conversation of this kind. */
const canAccess = (kind: 'TEAM' | 'DIRECT' | 'GROUP' = 'GROUP') => {
  prismaMock.conversation.findFirst.mockResolvedValue(conversation(kind));
  prismaMock.teamMembership.findUnique.mockResolvedValue({ id: 'tm1' });
  prismaMock.conversationMember.findUnique.mockResolvedValue({ leftAt: null });
};

const person = (id: string, firstName = 'Raj') => ({ id, firstName, lastName: 'Kumar', email: `${firstName.toLowerCase()}@mindroots.com`, avatarUrl: null });

const messageRow = (over: Record<string, unknown> = {}) => ({
  id: MESSAGE_ID,
  conversationId: CONVERSATION_ID,
  body: 'hello',
  createdAt: new Date(),
  editedAt: null,
  deletedAt: null,
  author: person(USER_ID),
  attachments: [],
  reactions: [],
  replyTo: null,
  ...over,
});

/** accessibleMessage's lookup: a message in this org written by `authorId`. */
const messageBy = (authorId: string) =>
  prismaMock.message.findFirst.mockResolvedValueOnce({ id: MESSAGE_ID, conversationId: CONVERSATION_ID, authorId, deletedAt: null });

beforeEach(() => {
  resetPrismaMock();
  jest.clearAllMocks();
  asRole('MEMBER');
  // recipientIds: nobody else to notify unless a test says so.
  prismaMock.conversationMember.findMany.mockResolvedValue([]);
  prismaMock.teamMembership.findMany.mockResolvedValue([]);
});

describe('conversation access is scoped to the workspace and membership', () => {
  it("reads another workspace's conversation as not found and scopes the lookup by organization", async () => {
    prismaMock.conversation.findFirst.mockResolvedValue(null);
    const res = await request(app).get(`/api/app/chat/conversations/${CONVERSATION_ID}/messages`).set(sessionHeaders());
    expect(res.status).toBe(404);
    expect(prismaMock.conversation.findFirst.mock.calls[0][0].where).toMatchObject({ id: CONVERSATION_ID, organizationId: ORG_ID });
    expect(prismaMock.message.findMany).not.toHaveBeenCalled();
  });

  it('hides a team channel from someone who is not in the team', async () => {
    prismaMock.conversation.findFirst.mockResolvedValue(conversation('TEAM'));
    prismaMock.teamMembership.findUnique.mockResolvedValue(null);
    const res = await request(app).get(`/api/app/chat/conversations/${CONVERSATION_ID}/messages`).set(sessionHeaders());
    expect(res.status).toBe(404);
    expect(prismaMock.teamMembership.findUnique.mock.calls[0][0].where).toEqual({ teamId_userId: { teamId: TEAM_ID, userId: USER_ID } });
  });

  it.each(['DIRECT', 'GROUP'] as const)('hides a %s conversation the user was never a member of', async (kind) => {
    prismaMock.conversation.findFirst.mockResolvedValue(conversation(kind));
    prismaMock.conversationMember.findUnique.mockResolvedValue(null);
    const res = await request(app).get(`/api/app/chat/conversations/${CONVERSATION_ID}/messages`).set(sessionHeaders());
    expect(res.status).toBe(404);
  });

  it.each(['DIRECT', 'GROUP'] as const)('hides a %s conversation the user has left', async (kind) => {
    prismaMock.conversation.findFirst.mockResolvedValue(conversation(kind));
    prismaMock.conversationMember.findUnique.mockResolvedValue({ leftAt: new Date() });
    const res = await request(app).get(`/api/app/chat/conversations/${CONVERSATION_ID}/messages`).set(sessionHeaders());
    expect(res.status).toBe(404);
  });

  it('lets a team member read the team channel', async () => {
    canAccess('TEAM');
    prismaMock.message.findMany.mockResolvedValue([messageRow()]);
    const res = await request(app).get(`/api/app/chat/conversations/${CONVERSATION_ID}/messages`).set(sessionHeaders());
    expect(res.status).toBe(200);
    expect(res.body.messages).toHaveLength(1);
    expect(res.body.hasMore).toBe(false);
  });
});

describe('ids are validated', () => {
  it('rejects a conversation id that is not a UUID', async () => {
    const res = await request(app).get('/api/app/chat/conversations/not-a-uuid').set(sessionHeaders());
    expect(res.status).toBe(400);
    expect(prismaMock.conversation.findFirst).not.toHaveBeenCalled();
  });

  it('rejects a message id that is not a UUID', async () => {
    const res = await request(app).patch('/api/app/chat/messages/123').set(sessionHeaders()).send({ body: 'edit' });
    expect(res.status).toBe(400);
    expect(prismaMock.message.findFirst).not.toHaveBeenCalled();
  });

  it('rejects an attachment id that is not a UUID', async () => {
    const res = await request(app).get('/api/app/chat/attachments/xyz').set(sessionHeaders());
    expect(res.status).toBe(400);
    expect(prismaMock.messageAttachment.findFirst).not.toHaveBeenCalled();
  });
});

describe('POST /api/app/chat/conversations/:id/messages', () => {
  const send = (body: Record<string, unknown>) =>
    request(app).post(`/api/app/chat/conversations/${CONVERSATION_ID}/messages`).set(sessionHeaders()).send(body);

  it('refuses an empty message with no attachments', async () => {
    canAccess();
    const res = await send({ body: '   ' });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Write a message or attach a file.');
    expect(prismaMock.message.create).not.toHaveBeenCalled();
  });

  it('refuses a message over 4000 characters', async () => {
    canAccess();
    const res = await send({ body: 'a'.repeat(4001) });
    expect(res.status).toBe(400);
    expect(prismaMock.message.create).not.toHaveBeenCalled();
  });

  it("refuses attachment ids that aren't all the caller's pending uploads in this conversation", async () => {
    canAccess();
    prismaMock.messageAttachment.findMany.mockResolvedValue([]);
    const res = await send({ body: 'see file', attachmentIds: [ATTACHMENT_ID] });
    expect(res.status).toBe(400);
    expect(prismaMock.message.create).not.toHaveBeenCalled();
    expect(prismaMock.messageAttachment.findMany.mock.calls[0][0].where).toEqual({
      id: { in: [ATTACHMENT_ID] },
      conversationId: CONVERSATION_ID,
      uploadedById: USER_ID,
      messageId: null,
    });
  });

  it('saves a text message in the caller’s workspace and echoes the clientId', async () => {
    canAccess();
    const createdAt = new Date();
    prismaMock.message.create.mockResolvedValue({ id: MESSAGE_ID, createdAt });
    prismaMock.message.findUniqueOrThrow.mockResolvedValue(messageRow({ body: 'hello team', createdAt }));
    prismaMock.conversation.findUnique.mockResolvedValue({ lastMessageAt: createdAt, lastMessagePreview: 'hello team' });
    const res = await send({ body: '  hello team  ', clientId: 'c-1' });
    expect(res.status).toBe(201);
    expect(res.body.clientId).toBe('c-1');
    expect(res.body.message.body).toBe('hello team');
    expect(prismaMock.message.create.mock.calls[0][0].data).toMatchObject({
      organizationId: ORG_ID,
      conversationId: CONVERSATION_ID,
      authorId: USER_ID,
      body: 'hello team',
    });
  });
});

describe('reactions', () => {
  it('refuses something that is not a single emoji', async () => {
    const res = await request(app).post(`/api/app/chat/messages/${MESSAGE_ID}/reactions`).set(sessionHeaders()).send({ emoji: 'lol' });
    expect(res.status).toBe(400);
    expect(prismaMock.messageReaction.create).not.toHaveBeenCalled();
  });

  it('accepts a thumbs up and returns the summarized reactions', async () => {
    messageBy(OTHER_USER_ID);
    canAccess();
    prismaMock.messageReaction.findUnique.mockResolvedValue(null);
    prismaMock.messageReaction.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{ emoji: '👍', userId: USER_ID }]);
    prismaMock.messageReaction.create.mockResolvedValue({});
    const res = await request(app).post(`/api/app/chat/messages/${MESSAGE_ID}/reactions`).set(sessionHeaders()).send({ emoji: '👍' });
    expect(res.status).toBe(200);
    expect(res.body.reactions).toEqual([{ emoji: '👍', count: 1, userIds: [USER_ID] }]);
    expect(prismaMock.messageReaction.create.mock.calls[0][0].data).toEqual({ messageId: MESSAGE_ID, userId: USER_ID, emoji: '👍' });
  });
});

describe('POST /api/app/chat/conversations/direct', () => {
  const openDirect = (userId: string) => request(app).post('/api/app/chat/conversations/direct').set(sessionHeaders()).send({ userId });

  it('refuses a conversation with yourself', async () => {
    const res = await openDirect(USER_ID);
    expect(res.status).toBe(400);
    expect(prismaMock.conversation.create).not.toHaveBeenCalled();
  });

  it('refuses someone who is not an active member of the workspace', async () => {
    prismaMock.organizationMembership.findMany.mockResolvedValue([]);
    const res = await openDirect(OTHER_USER_ID);
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('That person is not in this workspace.');
    expect(prismaMock.organizationMembership.findMany.mock.calls[0][0].where).toMatchObject({ organizationId: ORG_ID, userId: { in: [OTHER_USER_ID] } });
    expect(prismaMock.conversation.create).not.toHaveBeenCalled();
  });

  it('returns 200 for a pair that already has a conversation', async () => {
    prismaMock.organizationMembership.findMany.mockResolvedValue([{ userId: OTHER_USER_ID }]);
    prismaMock.conversation.findUnique.mockResolvedValue({ id: CONVERSATION_ID });
    prismaMock.conversation.findFirst.mockResolvedValue(null);
    const res = await openDirect(OTHER_USER_ID);
    expect(res.status).toBe(200);
    expect(prismaMock.conversation.create).not.toHaveBeenCalled();
  });

  it('creates a new pair with a sorted directKey and returns 201', async () => {
    prismaMock.organizationMembership.findMany.mockResolvedValue([{ userId: OTHER_USER_ID }]);
    prismaMock.conversation.findUnique.mockResolvedValue(null);
    prismaMock.conversation.create.mockResolvedValue({ id: CONVERSATION_ID });
    prismaMock.conversation.findFirst.mockResolvedValue(null);
    const res = await openDirect(OTHER_USER_ID);
    expect(res.status).toBe(201);
    const directKey = [USER_ID, OTHER_USER_ID].sort().join(':');
    expect(prismaMock.conversation.findUnique.mock.calls[0][0].where).toEqual({ organizationId_directKey: { organizationId: ORG_ID, directKey } });
    expect(prismaMock.conversation.create.mock.calls[0][0].data).toMatchObject({
      organizationId: ORG_ID,
      kind: 'DIRECT',
      directKey,
      members: { create: [{ userId: USER_ID }, { userId: OTHER_USER_ID }] },
    });
  });
});

describe('group-only actions', () => {
  it.each(['DIRECT', 'TEAM'] as const)('refuses renaming a %s conversation', async (kind) => {
    canAccess(kind);
    const res = await request(app).patch(`/api/app/chat/conversations/${CONVERSATION_ID}`).set(sessionHeaders()).send({ title: 'New name' });
    expect(res.status).toBe(400);
    expect(prismaMock.conversation.update).not.toHaveBeenCalled();
  });

  it.each(['DIRECT', 'TEAM'] as const)('refuses adding people to a %s conversation', async (kind) => {
    canAccess(kind);
    const res = await request(app).post(`/api/app/chat/conversations/${CONVERSATION_ID}/members`).set(sessionHeaders()).send({ userIds: [THIRD_USER_ID] });
    expect(res.status).toBe(400);
    expect(prismaMock.conversationMember.upsert).not.toHaveBeenCalled();
  });

  it.each(['DIRECT', 'TEAM'] as const)('refuses leaving a %s conversation', async (kind) => {
    canAccess(kind);
    const res = await request(app).post(`/api/app/chat/conversations/${CONVERSATION_ID}/leave`).set(sessionHeaders());
    expect(res.status).toBe(400);
    expect(prismaMock.conversationMember.update).not.toHaveBeenCalled();
  });

  it('lets a group member add a colleague from the workspace', async () => {
    canAccess('GROUP');
    // activeMemberIds, then recipientIds, both read organizationMembership.findMany.
    prismaMock.organizationMembership.findMany.mockImplementation(({ where }) => where.userId.in.map((userId: string) => ({ userId })));
    // recipientIds and conversationMembers both read conversationMember.findMany.
    prismaMock.conversationMember.findMany.mockResolvedValue(
      [USER_ID, THIRD_USER_ID].map((userId) => ({ userId, lastReadAt: null, leftAt: null, user: { ...person(userId), isActive: true } })),
    );
    const res = await request(app).post(`/api/app/chat/conversations/${CONVERSATION_ID}/members`).set(sessionHeaders()).send({ userIds: [THIRD_USER_ID] });
    expect(res.status).toBe(200);
    expect(prismaMock.conversationMember.upsert.mock.calls[0][0].create).toEqual({ conversationId: CONVERSATION_ID, userId: THIRD_USER_ID });
    expect(res.body.members.map((m: { userId: string }) => m.userId)).toEqual([USER_ID, THIRD_USER_ID]);
  });
});

describe('editing and deleting messages', () => {
  it("refuses editing someone else's message", async () => {
    messageBy(OTHER_USER_ID);
    canAccess();
    const res = await request(app).patch(`/api/app/chat/messages/${MESSAGE_ID}`).set(sessionHeaders()).send({ body: 'changed' });
    expect(res.status).toBe(403);
    expect(prismaMock.message.update).not.toHaveBeenCalled();
    expect(prismaMock.message.findFirst.mock.calls[0][0].where).toEqual({ id: MESSAGE_ID, organizationId: ORG_ID });
  });

  it('lets the author edit their own message', async () => {
    messageBy(USER_ID);
    canAccess();
    prismaMock.message.findFirst.mockResolvedValueOnce(null); // refreshLastMessage
    prismaMock.message.findUniqueOrThrow.mockResolvedValue(messageRow({ body: 'changed', editedAt: new Date() }));
    const res = await request(app).patch(`/api/app/chat/messages/${MESSAGE_ID}`).set(sessionHeaders()).send({ body: 'changed' });
    expect(res.status).toBe(200);
    expect(prismaMock.message.update.mock.calls[0][0]).toMatchObject({ where: { id: MESSAGE_ID }, data: { body: 'changed' } });
  });

  it("refuses a regular member deleting someone else's message", async () => {
    messageBy(OTHER_USER_ID);
    canAccess();
    const res = await request(app).delete(`/api/app/chat/messages/${MESSAGE_ID}`).set(sessionHeaders());
    expect(res.status).toBe(403);
    expect(prismaMock.message.update).not.toHaveBeenCalled();
  });

  it.each(['OWNER', 'ADMIN'])("lets an %s delete someone else's message", async (role) => {
    asRole(role);
    messageBy(OTHER_USER_ID);
    canAccess();
    prismaMock.message.findFirst.mockResolvedValueOnce(null); // refreshLastMessage
    prismaMock.messageAttachment.findMany.mockResolvedValue([]);
    prismaMock.message.findUniqueOrThrow.mockResolvedValue(messageRow({ author: person(OTHER_USER_ID, 'Suraj'), body: '', deletedAt: new Date() }));
    const res = await request(app).delete(`/api/app/chat/messages/${MESSAGE_ID}`).set(sessionHeaders());
    expect(res.status).toBe(200);
    expect(res.body.message.deleted).toBe(true);
    expect(prismaMock.message.update.mock.calls[0][0]).toMatchObject({ where: { id: MESSAGE_ID }, data: { body: '' } });
  });
});

describe('file uploads', () => {
  const upload = (bytes: Buffer, filename: string) =>
    request(app).post(`/api/app/chat/conversations/${CONVERSATION_ID}/attachments`).set(sessionHeaders()).attach('file', bytes, filename);

  it('refuses a file whose bytes are not an allowed type, whatever its name', async () => {
    canAccess();
    const res = await upload(Buffer.from('MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00\xff\xff', 'latin1'), 'invoice.pdf');
    expect(res.status).toBe(415);
    expect(putFile).not.toHaveBeenCalled();
    expect(prismaMock.messageAttachment.create).not.toHaveBeenCalled();
  });

  it('stores a real PNG with the MIME type detected from its bytes', async () => {
    canAccess();
    prismaMock.messageAttachment.findMany.mockResolvedValue([]); // cleanupAbandonedUploads
    prismaMock.messageAttachment.create.mockImplementation(({ data }) => ({
      id: ATTACHMENT_ID,
      fileName: data.fileName,
      mimeType: data.mimeType,
      sizeBytes: data.sizeBytes,
      createdAt: new Date(),
    }));
    const res = await upload(PNG_1X1, 'pixel.txt');
    expect(res.status).toBe(201);
    expect(res.body.attachment.mimeType).toBe('image/png');
    expect(putFile).toHaveBeenCalledWith(`${ORG_ID}/test-key`, expect.any(Buffer));
    expect(prismaMock.messageAttachment.create.mock.calls[0][0].data).toMatchObject({
      organizationId: ORG_ID,
      conversationId: CONVERSATION_ID,
      uploadedById: USER_ID,
      fileName: 'pixel.txt',
      sizeBytes: PNG_1X1.length,
    });
  });

  it('refuses uploading to a conversation the user cannot access', async () => {
    prismaMock.conversation.findFirst.mockResolvedValue(null);
    const res = await upload(PNG_1X1, 'pixel.png');
    expect(res.status).toBe(404);
    expect(putFile).not.toHaveBeenCalled();
  });
});

describe('GET /api/app/chat/attachments/:id', () => {
  it('reads a file from another workspace as not found', async () => {
    prismaMock.messageAttachment.findFirst.mockResolvedValue(null);
    const res = await request(app).get(`/api/app/chat/attachments/${ATTACHMENT_ID}`).set(sessionHeaders());
    expect(res.status).toBe(404);
    expect(prismaMock.messageAttachment.findFirst.mock.calls[0][0].where).toEqual({ id: ATTACHMENT_ID, organizationId: ORG_ID });
    expect(openFile).not.toHaveBeenCalled();
  });

  it("hides someone else's unsent upload", async () => {
    canAccess();
    prismaMock.messageAttachment.findFirst.mockResolvedValue({
      conversationId: CONVERSATION_ID, messageId: null, uploadedById: OTHER_USER_ID,
      fileName: 'draft.png', mimeType: 'image/png', sizeBytes: PNG_1X1.length, storageKey: `${ORG_ID}/k`,
    });
    const res = await request(app).get(`/api/app/chat/attachments/${ATTACHMENT_ID}`).set(sessionHeaders());
    expect(res.status).toBe(404);
    expect(openFile).not.toHaveBeenCalled();
  });

  it('streams a sent file to a conversation member with safe headers', async () => {
    canAccess();
    prismaMock.messageAttachment.findFirst.mockResolvedValue({
      conversationId: CONVERSATION_ID, messageId: MESSAGE_ID, uploadedById: OTHER_USER_ID,
      fileName: 'pixel.png', mimeType: 'image/png', sizeBytes: PNG_1X1.length, storageKey: `${ORG_ID}/k`,
    });
    (openFile as jest.Mock).mockReturnValue(Readable.from([PNG_1X1]));
    const res = await request(app).get(`/api/app/chat/attachments/${ATTACHMENT_ID}`).set(sessionHeaders());
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-disposition']).toMatch(/^inline;/);
    expect(Buffer.compare(res.body as Buffer, PNG_1X1)).toBe(0);
  });
});
