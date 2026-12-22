import request from 'supertest';
import { prismaMock, resetPrismaMock, activeMembership, sessionHeaders, OTHER_USER_ID, ORG_ID, TEAM_ID, USER_ID } from '../prismaMock';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));
jest.mock('../../src/services/StorageService', () => ({ ...jest.requireActual('../../src/services/StorageService'), deleteFile: jest.fn().mockResolvedValue(undefined) }));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { deleteFile } = require('../../src/services/StorageService') as { deleteFile: jest.Mock };

import app from '../../src/index';

const asRole = (role: string) => prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership(role));
const teamRow = { id: TEAM_ID, name: 'Dev Team', description: null, createdAt: new Date(), members: [] };

beforeEach(() => {
  resetPrismaMock();
  prismaMock.team.findFirst.mockResolvedValue(teamRow);
});

describe('teams', () => {
  it('a regular member can’t create a team (D38)', async () => {
    asRole('MEMBER');
    const res = await request(app).post('/api/app/teams').set(sessionHeaders()).send({ name: 'Data Team' });
    expect(res.status).toBe(403);
    expect(prismaMock.team.create).not.toHaveBeenCalled();
  });

  it('a manager creates a team and becomes its lead', async () => {
    asRole('MANAGER');
    prismaMock.organizationMembership.findMany.mockResolvedValue([{ userId: OTHER_USER_ID }]);
    prismaMock.team.create.mockResolvedValue({ id: TEAM_ID });
    const res = await request(app).post('/api/app/teams').set(sessionHeaders()).send({ name: 'Dev Team', memberIds: [OTHER_USER_ID] });
    expect(res.status).toBe(201);
    const created = prismaMock.team.create.mock.calls[0][0].data;
    expect(created.organizationId).toBe(ORG_ID);
    expect(created.members.create).toEqual([{ userId: USER_ID, role: 'LEAD' }, { userId: OTHER_USER_ID, role: 'MEMBER' }]);
  });

  it('refuses adding people from outside the workspace', async () => {
    asRole('MANAGER');
    prismaMock.organizationMembership.findMany.mockResolvedValue([]);
    const res = await request(app).post('/api/app/teams').set(sessionHeaders()).send({ name: 'X', memberIds: [OTHER_USER_ID] });
    expect(res.status).toBe(400);
    expect(prismaMock.team.create).not.toHaveBeenCalled();
  });

  it('a regular team member cannot add people', async () => {
    asRole('MEMBER');
    prismaMock.teamMembership.findUnique.mockResolvedValue({ role: 'MEMBER' });
    const res = await request(app).post(`/api/app/teams/${TEAM_ID}/members`).set(sessionHeaders()).send({ userIds: [OTHER_USER_ID] });
    expect(res.status).toBe(403);
  });

  it('a team lead can add people', async () => {
    asRole('MEMBER');
    prismaMock.teamMembership.findUnique.mockResolvedValue({ role: 'LEAD' });
    prismaMock.organizationMembership.findMany.mockResolvedValue([{ userId: OTHER_USER_ID }]);
    prismaMock.teamMembership.createMany.mockResolvedValue({ count: 1 });
    const res = await request(app).post(`/api/app/teams/${TEAM_ID}/members`).set(sessionHeaders()).send({ userIds: [OTHER_USER_ID] });
    expect(res.status).toBe(201);
    expect(res.body.added).toBe(1);
  });

  it('anyone can leave, but the last lead cannot while others remain', async () => {
    asRole('MEMBER');
    prismaMock.teamMembership.findUnique.mockResolvedValue({ id: 'tm1', role: 'LEAD' });
    prismaMock.teamMembership.count.mockResolvedValueOnce(1).mockResolvedValueOnce(3);
    const res = await request(app).delete(`/api/app/teams/${TEAM_ID}/members/${USER_ID}`).set(sessionHeaders());
    expect(res.status).toBe(409);
    expect(prismaMock.teamMembership.delete).not.toHaveBeenCalled();
  });

  it('a member leaving their own team needs no special role', async () => {
    asRole('MEMBER');
    prismaMock.teamMembership.findUnique.mockResolvedValue({ id: 'tm1', role: 'MEMBER' });
    const res = await request(app).delete(`/api/app/teams/${TEAM_ID}/members/${USER_ID}`).set(sessionHeaders());
    expect(res.status).toBe(200);
  });

  it("another workspace's team reads as not found", async () => {
    asRole('OWNER');
    prismaMock.team.findFirst.mockResolvedValue(null);
    const res = await request(app).delete(`/api/app/teams/${TEAM_ID}`).set(sessionHeaders());
    expect(res.status).toBe(404);
    expect(prismaMock.team.findFirst.mock.calls[0][0].where.organizationId).toBe(ORG_ID);
  });

  it('deleting a team also removes its chat files from storage', async () => {
    asRole('OWNER');
    prismaMock.team.findFirst.mockResolvedValue({ id: TEAM_ID, name: 'AI Team' });
    prismaMock.messageAttachment.findMany.mockResolvedValue([{ storageKey: 'org/a.png' }, { storageKey: 'org/b.pdf' }]);
    prismaMock.team.delete.mockResolvedValue({});
    prismaMock.auditEvent.create.mockResolvedValue({});
    const res = await request(app).delete(`/api/app/teams/${TEAM_ID}`).set(sessionHeaders());
    expect(res.status).toBe(200);
    expect(prismaMock.messageAttachment.findMany.mock.calls[0][0].where).toEqual({ organizationId: ORG_ID, conversation: { teamId: TEAM_ID } });
    expect(deleteFile.mock.calls.map((c) => c[0])).toEqual(['org/a.png', 'org/b.pdf']);
  });
});
