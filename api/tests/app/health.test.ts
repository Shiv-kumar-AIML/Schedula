import request from 'supertest';

jest.mock('../../src/lib/prisma', () => ({ prisma: {} }));

import app from '../../src/index';

it('GET /health', async () => {
  const res = await request(app).get('/health');
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ status: 'ok', service: 'skedula-api' });
});
