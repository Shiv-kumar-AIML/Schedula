import request from 'supertest';
import { prismaMock, resetPrismaMock, activeMembership, pimonHeaders, ORG_ID, USER_ID } from '../prismaMock';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));

import app from '../../src/index';
import { signAccessToken } from '../../src/utils/sessionToken';

const CONVERSATION_ID = '33333333-3333-4333-8333-333333333333';
const fetchMock = jest.fn();
const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// A browser request: session cookie + CSRF double-submit.
const asUser = (req: request.Test) =>
  req
    .set('Cookie', `skedula_access_token=${signAccessToken({ sub: USER_ID, org: ORG_ID })}; XSRF-TOKEN=t`)
    .set('X-XSRF-TOKEN', 't');

beforeAll(() => {
  global.fetch = fetchMock as unknown as typeof fetch;
});

beforeEach(() => {
  resetPrismaMock();
  fetchMock.mockReset();
  prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership());
});

describe('POST /api/app/ai/chat → ai-service', () => {
  it('forwards with the internal key and the SESSION identity, not anything the client sent', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(201, { id: CONVERSATION_ID }))
      .mockResolvedValueOnce(jsonResponse(200, { user_message: { role: 'user' }, assistant_message: { content: 'Hi!' } }));

    const res = await asUser(request(app).post('/api/app/ai/chat'))
      .set('X-User-Id', '99999999-9999-4999-8999-999999999999') // ignored: not the internal channel
      .send({ message: 'Hello Pimon' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ conversationId: CONVERSATION_ID, reply: 'Hi!' });

    const [createUrl, createInit] = fetchMock.mock.calls[0];
    expect(createUrl).toBe('http://ai-service.test/internal/conversations');
    expect(createInit.headers).toMatchObject({
      'X-Internal-Service-Key': process.env.INTERNAL_SERVICE_KEY,
      'X-User-Id': USER_ID,
      'X-Organization-Id': ORG_ID,
    });

    const [generateUrl, generateInit] = fetchMock.mock.calls[1];
    expect(generateUrl).toBe(`http://ai-service.test/internal/conversations/${CONVERSATION_ID}/generate`);
    expect(JSON.parse(generateInit.body)).toEqual({ content: 'Hello Pimon' });
  });

  it('rejects a conversationId that is not a UUID before calling ai-service', async () => {
    const res = await asUser(request(app).post('/api/app/ai/chat')).send({ conversationId: '..%2Fother', message: 'hi' });
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects an empty message', async () => {
    const res = await asUser(request(app).post('/api/app/ai/chat')).send({ message: '   ' });
    expect(res.status).toBe(400);
  });

  it('answers 502 when ai-service is unreachable', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    const res = await asUser(request(app).post('/api/app/ai/chat')).send({ conversationId: CONVERSATION_ID, message: 'hi' });
    expect(res.status).toBe(502);
  });

  it("passes ai-service's own status through", async () => {
    fetchMock.mockResolvedValue(jsonResponse(404, { message: 'Conversation not found' }));
    const res = await asUser(request(app).post('/api/app/ai/chat')).send({ conversationId: CONVERSATION_ID, message: 'hi' });
    expect(res.status).toBe(404);
  });
});

describe('GET /api/app/ai/conversations', () => {
  it('lists through ai-service', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, [{ id: CONVERSATION_ID }]));
    const res = await request(app).get('/api/app/ai/conversations').set(pimonHeaders());
    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls[0][0]).toBe('http://ai-service.test/internal/conversations');
  });
});
