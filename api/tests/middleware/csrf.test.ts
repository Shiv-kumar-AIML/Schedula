import request from 'supertest';
import { prismaMock, resetPrismaMock, activeMembership, ORG_ID, USER_ID } from '../prismaMock';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));

import app from '../../src/index';
import { signAccessToken } from '../../src/utils/sessionToken';

const sessionCookie = () => `skedula_access_token=${signAccessToken({ sub: USER_ID, org: ORG_ID })}`;

beforeEach(() => {
  resetPrismaMock();
  prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership());
  prismaMock.team.create.mockResolvedValue({ id: 't1' });
  prismaMock.team.findFirst.mockResolvedValue({ id: 't1', name: 'AI Team', description: null, createdAt: new Date(), members: [] });
  prismaMock.organizationMembership.findMany.mockResolvedValue([]);
});

describe('CSRF', () => {
  it('blocks a browser write without the token', async () => {
    const res = await request(app).post('/api/app/teams').set('Cookie', sessionCookie()).send({ name: 'AI Team' });
    expect(res.status).toBe(403);
  });

  it('allows a browser write whose header mirrors the cookie', async () => {
    const res = await request(app)
      .post('/api/app/teams')
      .set('Cookie', `${sessionCookie()}; XSRF-TOKEN=abc123`)
      .set('X-XSRF-TOKEN', 'abc123')
      .send({ name: 'AI Team' });
    expect(res.status).toBe(201);
  });
});
