import request from 'supertest';
import { prismaMock, resetPrismaMock, ORG_ID, USER_ID } from '../prismaMock';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));

import app from '../../src/index';

const refresh = () =>
  request(app).post('/api/app/auth/refresh').set('Cookie', 'skedula_refresh_token=old; XSRF-TOKEN=t').set('X-XSRF-TOKEN', 't');
const session = { id: 's1', userId: USER_ID, organizationId: ORG_ID, expiresAt: new Date(Date.now() + 86_400_000) };
const cleared = (res: request.Response) => ((res.headers['set-cookie'] as unknown as string[] | undefined) ?? []).some((c) => /skedula_access_token=;/.test(c));

beforeEach(() => resetPrismaMock());

describe('POST /api/app/auth/refresh', () => {
  it('rotates a live session and sets new cookies', async () => {
    prismaMock.userSession.findUnique.mockResolvedValue(session);
    prismaMock.userSession.updateMany.mockResolvedValue({ count: 1 });
    const res = await refresh();
    expect(res.status).toBe(200);
    expect(prismaMock.userSession.updateMany.mock.calls[0][0].where).toEqual(expect.objectContaining({ id: 's1', tokenHash: expect.any(String) }));
  });

  it('a refresh that lost the race (token already rotated) does not clear the winner’s cookies', async () => {
    prismaMock.userSession.findUnique.mockResolvedValue(null);
    const res = await refresh();
    expect(res.status).toBe(401);
    expect(cleared(res)).toBe(false);
  });

  it('two refreshes with the same token: only one swap wins', async () => {
    prismaMock.userSession.findUnique.mockResolvedValue(session);
    prismaMock.userSession.updateMany.mockResolvedValue({ count: 0 });
    const res = await refresh();
    expect(res.status).toBe(401);
    expect(cleared(res)).toBe(false);
  });

  it('an expired session is deleted and signed out', async () => {
    prismaMock.userSession.findUnique.mockResolvedValue({ ...session, expiresAt: new Date(Date.now() - 1000) });
    const res = await refresh();
    expect(res.status).toBe(401);
    expect(prismaMock.userSession.delete).toHaveBeenCalled();
  });
});
