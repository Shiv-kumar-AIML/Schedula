import request from 'supertest';
import { prismaMock, resetPrismaMock, activeMembership, sessionHeaders, USER_ID } from '../prismaMock';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));

import app from '../../src/index';

beforeEach(() => {
  resetPrismaMock();
  prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership('MEMBER'));
});

describe('PATCH /api/app/profile', () => {
  it('updates only the caller', async () => {
    prismaMock.user.update.mockResolvedValue({ id: USER_ID, firstName: 'Asha' });
    const res = await request(app).patch('/api/app/profile').set(sessionHeaders()).send({ firstName: 'Asha', timezone: 'Asia/Kolkata' });
    expect(res.status).toBe(200);
    expect(prismaMock.user.update.mock.calls[0][0].where).toEqual({ id: USER_ID });
  });

  it('rejects an unknown timezone', async () => {
    const res = await request(app).patch('/api/app/profile').set(sessionHeaders()).send({ timezone: 'Mars/Olympus' });
    expect(res.status).toBe(400);
  });

  it('ignores fields it does not own (email cannot be changed here)', async () => {
    prismaMock.user.update.mockResolvedValue({ id: USER_ID });
    await request(app).patch('/api/app/profile').set(sessionHeaders()).send({ firstName: 'A', email: 'evil@x.test' });
    expect(prismaMock.user.update.mock.calls[0][0].data).toEqual({ firstName: 'A' });
  });
});
