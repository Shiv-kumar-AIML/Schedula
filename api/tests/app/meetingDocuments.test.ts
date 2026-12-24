import request from 'supertest';
import { Readable } from 'node:stream';
import { prismaMock, resetPrismaMock, activeMembership, sessionHeaders, pimonHeaders, USER_ID, OTHER_USER_ID, ORG_ID } from '../prismaMock';

// Pimon in meetings (D44, docs/08): documents, and questions answered from them.

const mockQueryRaw = jest.fn();
jest.mock('../../src/lib/prisma', () => {
  const { prismaMock: mock } = require('../prismaMock');
  return { prisma: new Proxy({}, { get: (_t, prop: string) => (prop === '$queryRaw' ? mockQueryRaw : mock[prop]) }) };
});
const emitToUsers = jest.fn();
jest.mock('../../src/realtime/socket', () => ({ emitToUsers: (...args: unknown[]) => emitToUsers(...args) }));
const putFile = jest.fn();
const deleteFile = jest.fn();
const openFile = jest.fn();
jest.mock('../../src/services/StorageService', () => ({
  newStorageKey: (org: string) => `${org}/key-1`,
  putFile: (...a: unknown[]) => putFile(...a),
  deleteFile: (...a: unknown[]) => deleteFile(...a),
  openFile: (...a: unknown[]) => openFile(...a),
}));
const aiServiceJson = jest.fn();
const aiServiceBytes = jest.fn();
jest.mock('../../src/services/AiServiceClient', () => {
  const actual = jest.requireActual('../../src/services/AiServiceClient');
  return { ...actual, aiServiceJson: (...a: unknown[]) => aiServiceJson(...a), aiServiceBytes: (...a: unknown[]) => aiServiceBytes(...a) };
});

import app from '../../src/index';
import { AiServiceError } from '../../src/services/AiServiceClient';
import { buildSources, fuse, isSmallTalk, quoteOf, toTsQuery, ASK_FAILED_TEXT, NO_DOCUMENTS_HINT } from '../../src/services/MeetingAskService';
import { readableKind } from '../../src/services/MeetingDocumentService';

const ID = '66666666-6666-4666-8666-666666666666';
const DOC = '77777777-7777-4777-8777-777777777777';
const ASK = '88888888-8888-4888-8888-888888888888';
const person = (id: string, firstName: string) => ({ id, firstName, lastName: '', avatarUrl: null });

const meeting = (overrides: Record<string, unknown> = {}) => ({
  id: ID,
  organizationId: ORG_ID,
  createdById: USER_ID,
  kind: 'MEETING',
  title: 'Design review',
  notes: null,
  agenda: 'Budget and launch date',
  location: null,
  allDay: false,
  startDate: null,
  startAt: new Date('2026-12-23T10:00:00Z'),
  endAt: new Date('2026-12-23T10:30:00Z'),
  meetingStatus: 'SCHEDULED',
  conversationId: 'conv-1',
  createdBy: person(USER_ID, 'Olivia'),
  attendees: [{ response: 'ACCEPTED', respondedAt: null, user: person(OTHER_USER_ID, 'Raj') }],
  guests: [{ id: 'g1', name: 'Vik', email: 'vik@x.test', lastJoinedAt: null }],
  ...overrides,
});

const docRow = (overrides: Record<string, unknown> = {}) => ({
  id: DOC,
  entryId: ID,
  organizationId: ORG_ID,
  fileName: 'plan.txt',
  mimeType: 'text/plain',
  sizeBytes: 20,
  storageKey: `${ORG_ID}/key-1`,
  status: 'PROCESSING',
  failureReason: null,
  pageCount: null,
  chunkCount: 0,
  uploadedById: OTHER_USER_ID,
  createdAt: new Date(),
  uploadedBy: { user: { firstName: 'Raj', lastName: '' } },
  ...overrides,
});

const askRow = (overrides: Record<string, unknown> = {}) => ({
  id: ASK,
  organizationId: ORG_ID,
  entryId: ID,
  askerId: USER_ID,
  question: 'What is the budget?',
  shared: false,
  status: 'PENDING',
  answer: null,
  sources: [],
  model: null,
  answeredAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  asker: { user: { firstName: 'Olivia', lastName: '' } },
  ...overrides,
});

const flush = async () => {
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r));
};

beforeEach(() => {
  resetPrismaMock();
  mockQueryRaw.mockReset();
  emitToUsers.mockReset();
  putFile.mockReset().mockResolvedValue(undefined);
  deleteFile.mockReset().mockResolvedValue(undefined);
  openFile.mockReset().mockImplementation(() => Readable.from([Buffer.from('Budget is 50,000.\n')]));
  aiServiceJson.mockReset();
  aiServiceBytes.mockReset();
  prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership('MEMBER'));
  prismaMock.calendarEntry.findFirst.mockResolvedValue(meeting());
  prismaMock.organization.findUnique.mockResolvedValue({ name: 'Mindroots', timezone: 'Asia/Kolkata' });
  prismaMock.user.findUnique.mockResolvedValue({ timezone: null });
  prismaMock.message.findMany.mockResolvedValue([]);
});

describe('documents', () => {
  it('detects what Pimon can read from the bytes, not the name', () => {
    expect(readableKind(Buffer.from('%PDF-1.7 ...'), 'x.txt')?.kind).toBe('pdf');
    expect(readableKind(Buffer.from('hello'), 'notes.md')?.kind).toBe('text');
    expect(readableKind(Buffer.from('{"a":1}'), 'data.json')).toBeNull();
    expect(readableKind(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'pic.png')).toBeNull();
    expect(readableKind(Buffer.from('MZ\x00\x01'), 'notes.txt')).toBeNull();
  });

  it('adds a document, stores it privately, and reads it in the background', async () => {
    prismaMock.meetingDocument.count.mockResolvedValue(0);
    prismaMock.meetingDocument.create.mockResolvedValue(docRow({ uploadedById: USER_ID }));
    prismaMock.meetingDocument.findFirst.mockResolvedValue(docRow());
    aiServiceBytes.mockResolvedValue({ pages: null, passages: [{ ordinal: 0, page: null, text: 'Budget is 50,000.', embedding: null }], embeddingModel: null });
    prismaMock.meetingDocumentChunk.deleteMany.mockResolvedValue({ count: 0 });
    prismaMock.meetingDocumentChunk.createMany.mockResolvedValue({ count: 1 });
    prismaMock.meetingDocument.updateMany.mockResolvedValue({ count: 1 });

    const res = await request(app).post(`/api/app/meetings/${ID}/documents`).set(sessionHeaders()).attach('file', Buffer.from('Budget is 50,000.\n'), 'plan.txt');
    expect(res.status).toBe(201);
    expect(res.body.document).toMatchObject({ fileName: 'plan.txt', status: 'PROCESSING', canRemove: true });
    expect(putFile).toHaveBeenCalledWith(`${ORG_ID}/key-1`, expect.any(Buffer));
    expect(prismaMock.meetingDocument.create.mock.calls[0][0].data).toMatchObject({ organizationId: ORG_ID, entryId: ID, uploadedById: USER_ID, mimeType: 'text/plain' });

    await flush();
    expect(aiServiceBytes).toHaveBeenCalledWith(expect.objectContaining({ id: USER_ID, organizationId: ORG_ID }), '/internal/documents/read?kind=text', expect.any(Buffer));
    expect(prismaMock.meetingDocumentChunk.createMany.mock.calls[0][0].data).toEqual([
      { organizationId: ORG_ID, documentId: DOC, ordinal: 0, page: null, text: 'Budget is 50,000.', embedding: [] },
    ]);
    expect(prismaMock.meetingDocument.updateMany).toHaveBeenCalledWith({ where: { id: DOC, status: 'PROCESSING' }, data: { status: 'READY', pageCount: null, chunkCount: 1, embeddingModel: null } });
    expect(emitToUsers).toHaveBeenCalledWith(ORG_ID, [USER_ID, OTHER_USER_ID], 'meeting:changed', { id: ID, documents: true });
  });

  it('marks it FAILED with the reader’s own reason', async () => {
    prismaMock.meetingDocument.count.mockResolvedValue(0);
    prismaMock.meetingDocument.create.mockResolvedValue(docRow({ fileName: 'scan.pdf', mimeType: 'application/pdf' }));
    prismaMock.meetingDocument.findFirst.mockResolvedValue(docRow({ mimeType: 'application/pdf' }));
    aiServiceBytes.mockRejectedValue(new AiServiceError(422, { message: { code: 'NO_TEXT', message: 'This PDF has no readable text (it may be a scan).' } }));
    prismaMock.meetingDocument.updateMany.mockResolvedValue({ count: 1 });

    await request(app).post(`/api/app/meetings/${ID}/documents`).set(sessionHeaders()).attach('file', Buffer.from('%PDF-1.7 x'), 'scan.pdf').expect(201);
    await flush();
    expect(aiServiceBytes.mock.calls[0][1]).toBe('/internal/documents/read?kind=pdf');
    expect(prismaMock.meetingDocument.updateMany).toHaveBeenCalledWith({ where: { id: DOC, status: 'PROCESSING' }, data: { status: 'FAILED', failureReason: 'This PDF has no readable text (it may be a scan).' } });
  });

  it('refuses unreadable types, a 21st file and an ended meeting', async () => {
    prismaMock.meetingDocument.count.mockResolvedValue(0);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
    expect((await request(app).post(`/api/app/meetings/${ID}/documents`).set(sessionHeaders()).attach('file', png, 'a.png')).status).toBe(415);
    prismaMock.meetingDocument.count.mockResolvedValue(20);
    expect((await request(app).post(`/api/app/meetings/${ID}/documents`).set(sessionHeaders()).attach('file', Buffer.from('hi'), 'a.txt')).status).toBe(400);
    prismaMock.calendarEntry.findFirst.mockResolvedValue(meeting({ meetingStatus: 'ENDED' }));
    expect((await request(app).post(`/api/app/meetings/${ID}/documents`).set(sessionHeaders()).attach('file', Buffer.from('hi'), 'a.txt')).status).toBe(409);
    expect(putFile).not.toHaveBeenCalled();
  });

  it('is 404 for someone not in the meeting (or another company)', async () => {
    prismaMock.calendarEntry.findFirst.mockResolvedValue(null);
    expect((await request(app).get(`/api/app/meetings/${ID}/documents`).set(sessionHeaders())).status).toBe(404);
    expect((await request(app).get(`/api/app/meetings/${ID}/documents/${DOC}/file`).set(sessionHeaders())).status).toBe(404);
    const { where } = prismaMock.calendarEntry.findFirst.mock.calls[0][0];
    expect(where).toMatchObject({ id: ID, organizationId: ORG_ID, kind: 'MEETING' });
  });

  it('downloads only as an attachment, sandboxed', async () => {
    prismaMock.meetingDocument.findFirst.mockResolvedValue(docRow({ status: 'READY', sizeBytes: 18 }));
    const res = await request(app).get(`/api/app/meetings/${ID}/documents/${DOC}/file`).set(sessionHeaders());
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/^attachment;/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain('sandbox');
    expect(prismaMock.meetingDocument.findFirst.mock.calls[0][0].where).toEqual({ id: DOC, entryId: ID, organizationId: ORG_ID });
  });

  it('only the uploader or the organiser removes one; the row goes before the file', async () => {
    // Raj's meeting, Olivia (attendee, not uploader) can't remove Sam's document.
    prismaMock.calendarEntry.findFirst.mockResolvedValue(meeting({ createdById: OTHER_USER_ID, createdBy: person(OTHER_USER_ID, 'Raj'), attendees: [{ response: 'ACCEPTED', respondedAt: null, user: person(USER_ID, 'Olivia') }] }));
    prismaMock.meetingDocument.findFirst.mockResolvedValue(docRow({ uploadedById: 'someone-else' }));
    expect((await request(app).delete(`/api/app/meetings/${ID}/documents/${DOC}`).set(sessionHeaders())).status).toBe(403);
    expect(prismaMock.meetingDocument.delete).not.toHaveBeenCalled();

    prismaMock.calendarEntry.findFirst.mockResolvedValue(meeting());
    prismaMock.meetingDocument.delete.mockResolvedValue({});
    expect((await request(app).delete(`/api/app/meetings/${ID}/documents/${DOC}`).set(sessionHeaders())).status).toBe(204);
    expect(prismaMock.meetingDocument.delete.mock.invocationCallOrder[0]).toBeLessThan(deleteFile.mock.invocationCallOrder[0]!);
    expect(deleteFile).toHaveBeenCalledWith(`${ORG_ID}/key-1`);
  });

  it('Pimon’s internal key can read the list but never upload or delete', async () => {
    const up = await request(app).post(`/api/app/meetings/${ID}/documents`).set(pimonHeaders()).attach('file', Buffer.from('hi'), 'a.txt');
    expect(up.status).toBe(403);
    expect((await request(app).delete(`/api/app/meetings/${ID}/documents/${DOC}`).set(pimonHeaders())).status).toBe(403);
    expect((await request(app).post(`/api/app/meetings/${ID}/asks`).set(pimonHeaders()).send({ question: 'x' })).status).toBe(403);
  });
});

describe('asking Pimon', () => {
  const answerFlow = () => {
    prismaMock.meetingAsk.findFirst.mockResolvedValueOnce(askRow()); // answerAsk loads it
    prismaMock.meetingDocumentChunk.count.mockResolvedValue(10);
    mockQueryRaw.mockResolvedValue([{ id: 'c2' }, { id: 'c1' }]);
    prismaMock.meetingDocumentChunk.findMany.mockResolvedValue([
      { id: 'c1', documentId: DOC, page: 1, text: 'Launch is in March.', document: { fileName: 'plan.pdf' } },
      { id: 'c2', documentId: DOC, page: 3, text: 'Budget is 50,000.', document: { fileName: 'plan.pdf' } },
    ]);
    aiServiceJson.mockImplementation(async (_actor: unknown, path: string) =>
      path === '/internal/meetings/query' ? { terms: ['budget', 'q3'], embedding: null, embeddingModel: null } : { answer: 'The budget is 50,000 [3].', cited: [3], found: true, model: 'm' },
    );
    prismaMock.meetingAsk.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.meetingAsk.findUnique.mockResolvedValue(askRow({ status: 'ANSWERED', answer: 'The budget is 50,000 [3].' }));
  };

  it('a private question: only the asker hears about it, and it is answered from this meeting only', async () => {
    prismaMock.meetingAsk.count.mockResolvedValue(0);
    prismaMock.meetingAsk.create.mockResolvedValue(askRow());
    answerFlow();
    const res = await request(app).post(`/api/app/meetings/${ID}/asks`).set(sessionHeaders()).send({ question: '  What is the budget?  ' });
    expect(res.status).toBe(202);
    expect(prismaMock.meetingAsk.create.mock.calls[0][0].data).toEqual({ organizationId: ORG_ID, entryId: ID, askerId: USER_ID, question: 'What is the budget?', shared: false });
    await flush();

    // The keyword search is scoped to this company and this meeting's READY documents.
    const sql = mockQueryRaw.mock.calls[0][0];
    expect(sql.values).toEqual(['budget | q3', ORG_ID, ID, 12]);
    expect(sql.strings.join('?')).toContain(`d."status" = 'READY'`);

    const answerCall = aiServiceJson.mock.calls.find((c) => c[1] === '/internal/meetings/answer');
    const sources = answerCall[2].body.sources;
    expect(sources.map((s: { label: string }) => s.label)).toEqual(['Meeting details', 'plan.pdf, page 3', 'plan.pdf, page 1']);
    expect(sources[0].text).toContain('Agenda:\nBudget and launch date');
    expect(answerCall[2].body.company).toBe('Mindroots');

    const saved = prismaMock.meetingAsk.updateMany.mock.calls[0][0];
    expect(saved.where).toEqual({ id: ASK, status: 'PENDING' });
    expect(saved.data).toMatchObject({ status: 'ANSWERED', answer: 'The budget is 50,000 [3].' });
    expect(saved.data.sources).toEqual([{ n: 3, kind: 'document', documentId: DOC, fileName: 'plan.pdf', page: 1, quote: 'Launch is in March.' }].map((x) => ({ ...x, page: 1 })));
    for (const call of emitToUsers.mock.calls) expect(call[1]).toEqual([USER_ID]);
  });

  it('a shared question goes to everyone in the meeting', async () => {
    prismaMock.meetingAsk.count.mockResolvedValue(0);
    prismaMock.meetingAsk.findFirst.mockResolvedValueOnce(null); // no duplicate
    prismaMock.meetingAsk.create.mockResolvedValue(askRow({ shared: true }));
    answerFlow();
    prismaMock.meetingAsk.findUnique.mockResolvedValue(askRow({ shared: true, status: 'ANSWERED', answer: 'x [1]' }));
    expect((await request(app).post(`/api/app/meetings/${ID}/asks`).set(sessionHeaders()).send({ question: 'What is the budget?', shared: true })).status).toBe(202);
    await flush();
    expect(emitToUsers).toHaveBeenCalledWith(ORG_ID, [USER_ID, OTHER_USER_ID], 'meeting:ask', expect.objectContaining({ meetingId: ID }));
  });

  it('the same shared question within 30 s returns the earlier one', async () => {
    prismaMock.meetingAsk.count.mockResolvedValue(0);
    prismaMock.meetingAsk.findFirst.mockResolvedValueOnce(askRow({ shared: true, askerId: OTHER_USER_ID, asker: { user: { firstName: 'Raj', lastName: '' } } }));
    const res = await request(app).post(`/api/app/meetings/${ID}/asks`).set(sessionHeaders()).send({ question: 'what is the BUDGET?', shared: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ duplicate: true, ask: { asker: { name: 'Raj' } } });
    expect(prismaMock.meetingAsk.create).not.toHaveBeenCalled();
  });

  it('one open question per person, three per meeting', async () => {
    prismaMock.meetingAsk.count.mockResolvedValueOnce(1);
    expect((await request(app).post(`/api/app/meetings/${ID}/asks`).set(sessionHeaders()).send({ question: 'x' })).body.code).toBe('BUSY');
    prismaMock.meetingAsk.count.mockResolvedValueOnce(0).mockResolvedValueOnce(3);
    const full = await request(app).post(`/api/app/meetings/${ID}/asks`).set(sessionHeaders()).send({ question: 'x' });
    expect(full.status).toBe(429);
    expect(full.body.code).toBe('FULL');
  });

  it('validates the question', async () => {
    expect((await request(app).post(`/api/app/meetings/${ID}/asks`).set(sessionHeaders()).send({ question: ' ' })).status).toBe(400);
    expect((await request(app).post(`/api/app/meetings/${ID}/asks`).set(sessionHeaders()).send({ question: 'x'.repeat(501) })).status).toBe(400);
    expect((await request(app).post(`/api/app/meetings/${ID}/asks`).set(sessionHeaders()).send({ question: 'x', meetingId: 'other' })).status).toBe(400);
  });

  it('when ai-service fails the question is marked FAILED, never left spinning', async () => {
    prismaMock.meetingAsk.count.mockResolvedValue(0);
    prismaMock.meetingAsk.create.mockResolvedValue(askRow());
    prismaMock.meetingAsk.findFirst.mockResolvedValueOnce(askRow());
    prismaMock.meetingDocumentChunk.count.mockResolvedValue(0);
    aiServiceJson.mockRejectedValue(new AiServiceError(503, 'down'));
    prismaMock.meetingAsk.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.meetingAsk.findUnique.mockResolvedValue(askRow({ status: 'FAILED', answer: ASK_FAILED_TEXT }));
    await request(app).post(`/api/app/meetings/${ID}/asks`).set(sessionHeaders()).send({ question: 'x' }).expect(202);
    await flush();
    expect(prismaMock.meetingAsk.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'FAILED', answer: ASK_FAILED_TEXT });
  });

  it('a greeting gets a friendly reply in code — no search, no LLM', async () => {
    prismaMock.meetingAsk.count.mockResolvedValue(0);
    prismaMock.meetingAsk.create.mockResolvedValue(askRow({ question: 'hhhhhhhi!!' }));
    prismaMock.meetingAsk.findFirst.mockResolvedValueOnce(askRow({ question: 'hhhhhhhi!!' }));
    prismaMock.meetingDocument.count.mockResolvedValue(0);
    prismaMock.meetingAsk.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.meetingAsk.findUnique.mockResolvedValue(askRow({ status: 'ANSWERED', answer: 'x' }));
    await request(app).post(`/api/app/meetings/${ID}/asks`).set(sessionHeaders()).send({ question: 'hhhhhhhi!!' }).expect(202);
    await flush();
    expect(aiServiceJson).not.toHaveBeenCalled();
    const data = prismaMock.meetingAsk.updateMany.mock.calls[0][0].data;
    expect(data).toMatchObject({ status: 'ANSWERED', sources: [] });
    expect(data.answer).toMatch(/^Hi! I’m Pimon/);
    expect(data.answer).toMatch(/No documents are attached yet/);
  });

  it('a real question in a meeting with no documents says where to add them', async () => {
    prismaMock.meetingAsk.count.mockResolvedValue(0);
    prismaMock.meetingAsk.create.mockResolvedValue(askRow());
    prismaMock.meetingAsk.findFirst.mockResolvedValueOnce(askRow());
    prismaMock.meetingDocument.count.mockResolvedValue(0);
    prismaMock.meetingDocumentChunk.count.mockResolvedValue(0);
    aiServiceJson.mockImplementation(async (_a: unknown, path: string) =>
      path === '/internal/meetings/query' ? { terms: ['budget'], embedding: null, embeddingModel: null } : { answer: 'This meeting’s documents, agenda and chat don’t say.', cited: [], found: false, model: 'm' },
    );
    prismaMock.meetingAsk.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.meetingAsk.findUnique.mockResolvedValue(askRow({ status: 'ANSWERED', answer: 'x' }));
    await request(app).post(`/api/app/meetings/${ID}/asks`).set(sessionHeaders()).send({ question: 'What is the budget?' }).expect(202);
    await flush();
    expect(prismaMock.meetingAsk.updateMany.mock.calls[0][0].data.answer).toBe(`This meeting’s documents, agenda and chat don’t say.${NO_DOCUMENTS_HINT}`);
  });

  it('lists shared questions and only my own private ones', async () => {
    prismaMock.meetingAsk.findMany.mockResolvedValue([askRow({ status: 'ANSWERED', answer: 'a [1]' })]);
    const res = await request(app).get(`/api/app/meetings/${ID}/asks`).set(sessionHeaders());
    expect(res.status).toBe(200);
    expect(prismaMock.meetingAsk.findMany.mock.calls[0][0].where).toEqual({ organizationId: ORG_ID, entryId: ID, OR: [{ shared: true }, { askerId: USER_ID }] });
  });
});

describe('search helpers', () => {
  it('builds a tsquery only from letters and digits', () => {
    expect(toTsQuery(["budget's", 'q3-plan', "x'):*|&!", 'Budget'])).toBe('budget | s | q3 | plan | x');
    expect(toTsQuery(['!!!'])).toBe('');
  });

  it('fuses rankings, favouring passages both searches found', () => {
    expect(fuse([['a', 'b', 'c'], ['c', 'd']], 3)).toEqual(['c', 'a', 'b']);
  });

  it('quotes the sentence that matches the answer, not the start of the passage', () => {
    const text = 'The partnerships workstream continues as discussed.\n\n## Launch\n\nThe Q3 launch budget is 48,750 rupees. The owner is Priya.';
    expect(quoteOf(text, 'What is the Q3 launch budget? 48,750 rupees [2]')).toBe('The Q3 launch budget is 48,750 rupees.');
  });

  it('tells small talk from real questions', () => {
    for (const q of ['hi', 'hhhhhhhi', 'Hello!!', 'heyyy pimon', 'thanks', 'Namaste 🙏', 'ok', '   ']) expect(isSmallTalk(q)).toBe(true);
    for (const q of ['hi, what is the budget?', 'who owns the launch', 'agenda?', 'launch ka budget kitna hai']) expect(isSmallTalk(q)).toBe(false);
  });

  it('numbers sources: meeting details, chat, then passages', () => {
    const s = buildSources('facts', 'Raj: hi', [{ id: 'c', documentId: 'd', fileName: 'f.pdf', page: 2, text: 't' }]);
    expect(s.map((x) => [x.n, x.label])).toEqual([[1, 'Meeting details'], [2, 'Meeting chat (latest messages)'], [3, 'f.pdf, page 2']]);
  });
});
