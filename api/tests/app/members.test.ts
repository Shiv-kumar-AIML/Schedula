import request from 'supertest';
import { prismaMock, resetPrismaMock, activeMembership, pimonHeaders, OTHER_USER_ID, USER_ID } from '../prismaMock';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));

import app from '../../src/index';

const patch = (userId: string, body: object) => request(app).patch(`/api/app/members/${userId}`).set(pimonHeaders()).send(body);

beforeEach(() => resetPrismaMock());

// The first findUnique is authenticateUser's own lookup; the second is the target member.
const actorAndTarget = (actorRole: string, target: object) =>
  prismaMock.organizationMembership.findUnique.mockResolvedValueOnce(activeMembership(actorRole)).mockResolvedValueOnce(target);

describe('PATCH /api/app/members/:userId', () => {
  it('never lets the last owner be demoted', async () => {
    actorAndTarget('OWNER', { id: 'm2', role: 'OWNER', isActive: true });
    prismaMock.organizationMembership.count.mockResolvedValue(1);
    const res = await patch(OTHER_USER_ID, { role: 'MEMBER' });
    expect(res.status).toBe(409);
    expect(prismaMock.organizationMembership.update).not.toHaveBeenCalled();
  });

  it('stops an admin from touching an owner', async () => {
    actorAndTarget('ADMIN', { id: 'm2', role: 'OWNER', isActive: true });
    const res = await patch(OTHER_USER_ID, { isActive: false });
    expect(res.status).toBe(403);
  });

  it('stops an admin from promoting someone to admin', async () => {
    actorAndTarget('ADMIN', { id: 'm2', role: 'MEMBER', isActive: true });
    const res = await patch(OTHER_USER_ID, { role: 'ADMIN' });
    expect(res.status).toBe(403);
  });

  it('refuses changing yourself', async () => {
    prismaMock.organizationMembership.findUnique.mockResolvedValueOnce(activeMembership('OWNER'));
    const res = await patch(USER_ID, { role: 'MEMBER' });
    expect(res.status).toBe(403);
  });

  it('removing someone also takes them out of every team', async () => {
    actorAndTarget('ADMIN', { id: 'm2', role: 'MEMBER', isActive: true });
    prismaMock.organizationMembership.findUnique.mockResolvedValueOnce({ role: 'MEMBER', isActive: false, user: {} });
    const res = await patch(OTHER_USER_ID, { isActive: false });
    expect(res.status).toBe(200);
    expect(prismaMock.teamMembership.deleteMany.mock.calls[0][0].where.userId).toBe(OTHER_USER_ID);
  });
});
