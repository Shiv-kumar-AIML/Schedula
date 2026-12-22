import request from 'supertest';
import { prismaMock, resetPrismaMock, activeMembership, pimonHeaders, ORG_ID, USER_ID } from '../prismaMock';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));

import app from '../../src/index';
import { signAccessToken } from '../../src/utils/sessionToken';

beforeEach(() => {
  resetPrismaMock();
  prismaMock.team.findMany.mockResolvedValue([]);
  prismaMock.teamMembership.findMany.mockResolvedValue([]);
});

describe('authenticateUser — Pimon (internal key) channel', () => {
  it('lets ai-service act as a user who is an active member', async () => {
    prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership());

    const res = await request(app).get('/api/app/teams').set(pimonHeaders());

    expect(res.status).toBe(200);
    expect(prismaMock.organizationMembership.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { organizationId_userId: { organizationId: ORG_ID, userId: USER_ID } } }),
    );
    // Teams are always scoped to the acting organization.
    expect(prismaMock.team.findMany.mock.calls[0][0].where.organizationId).toBe(ORG_ID);
  });

  it('rejects a wrong key', async () => {
    const res = await request(app).get('/api/app/teams').set(pimonHeaders({ 'X-Internal-Service-Key': 'nope' }));
    expect(res.status).toBe(401);
    expect(prismaMock.organizationMembership.findUnique).not.toHaveBeenCalled();
  });

  it('rejects a valid key with a malformed acting user', async () => {
    const res = await request(app).get('/api/app/teams').set(pimonHeaders({ 'X-User-Id': '../other' }));
    expect(res.status).toBe(401);
  });

  it('never lets the key bypass membership: a non-member is refused', async () => {
    prismaMock.organizationMembership.findUnique.mockResolvedValue(null);
    const res = await request(app).get('/api/app/teams').set(pimonHeaders());
    expect(res.status).toBe(401);
  });

  it('refuses a deactivated membership with 403', async () => {
    prismaMock.organizationMembership.findUnique.mockResolvedValue({ ...activeMembership(), isActive: false });
    const res = await request(app).get('/api/app/teams').set(pimonHeaders());
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ORGANIZATION_ACCESS_REVOKED');
  });
});

describe('authenticateUser — web session channel', () => {
  it('accepts a valid access cookie', async () => {
    prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership('MEMBER'));
    const token = signAccessToken({ sub: USER_ID, org: ORG_ID });

    const res = await request(app).get('/api/app/teams').set('Cookie', `skedula_access_token=${token}`);

    expect(res.status).toBe(200);
  });

  it('rejects a request with no credentials', async () => {
    const res = await request(app).get('/api/app/teams');
    expect(res.status).toBe(401);
  });
});

describe('requireRole', () => {
  it('stops a MEMBER from changing workspace roles', async () => {
    prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership('MEMBER'));
    const res = await request(app)
      .patch('/api/app/members/44444444-4444-4444-8444-444444444444')
      .set(pimonHeaders())
      .send({ role: 'ADMIN' });
    expect(res.status).toBe(403);
    expect(prismaMock.organizationMembership.update).not.toHaveBeenCalled();
  });
});

describe('sessions without a workspace', () => {
  it('are sent to onboarding by workspace routes', async () => {
    const token = signAccessToken({ sub: USER_ID, org: null });
    const res = await request(app).get('/api/app/teams').set('Cookie', `skedula_access_token=${token}`);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('NO_WORKSPACE');
  });
});

describe('authenticateUser — Pimon can only propose changes', () => {
  it.each([
    ['post', '/api/app/calendar/entries'],
    ['delete', '/api/app/teams/00000000-0000-4000-8000-000000000001'],
    ['patch', '/api/app/profile'],
    ['post', '/api/app/approvals/00000000-0000-4000-8000-000000000001/approve'],
  ] as const)('refuses %s %s with the internal key, before touching the database', async (method, path) => {
    const res = await request(app)[method](path).set(pimonHeaders()).send({});
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('APPROVAL_REQUIRED');
    expect(prismaMock.organizationMembership.findUnique).not.toHaveBeenCalled();
  });

  it('still lets it propose, and search with POST', async () => {
    const { pimonMayCall } = await import('../../src/middleware/auth');
    expect(pimonMayCall('POST', '/api/app/approvals')).toBe(true);
    expect(pimonMayCall('POST', '/api/app/calendar/slots?x=1')).toBe(true);
    expect(pimonMayCall('GET', '/api/app/teams')).toBe(true);
    expect(pimonMayCall('POST', '/api/app/approvals/abc/approve')).toBe(false);
  });
});
