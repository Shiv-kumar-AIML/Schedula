import request from 'supertest';
import { prismaMock, resetPrismaMock, activeMembership, sessionHeaders, pimonHeaders, ORG_ID, USER_ID, OTHER_USER_ID, TEAM_ID } from '../prismaMock';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));
const emitToUsers = jest.fn();
jest.mock('../../src/realtime/socket', () => ({ emitToUsers: (...args: unknown[]) => emitToUsers(...args) }));

import app from '../../src/index';

const TASK_ID = '12121212-1212-4121-8121-121212121212';
const THIRD = '34343434-3434-4343-8343-343434343434';
const MANAGER_USER = '56565656-5656-4565-8565-565656565656';

const asRole = (role: string) => {
  prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership(role));
  prismaMock.organizationMembership.findFirst.mockImplementation(async (args: { where: { userId: string } }) =>
    [USER_ID, OTHER_USER_ID, THIRD].includes(args.where.userId) ? { role, user: { firstName: 'Riya', lastName: 'Sharma' } } : null,
  );
};

const person = (userId: string, firstName: string) => ({ userId, user: { firstName, lastName: '', avatarUrl: null } });
const taskRow = (overrides: Record<string, unknown> = {}) => ({
  id: TASK_ID,
  title: 'Q4 report',
  description: null,
  status: 'TODO',
  priority: 'MEDIUM',
  dueOn: new Date('2027-01-08T00:00:00Z'),
  completedAt: null,
  completionNote: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  assignee: person(OTHER_USER_ID, 'Riya'),
  createdBy: person(USER_ID, 'Shiv'),
  team: null,
  _count: { comments: 0 },
  teamId: null,
  assigneeUserId: OTHER_USER_ID,
  createdByUserId: USER_ID,
  ...overrides,
});

beforeEach(() => {
  resetPrismaMock();
  emitToUsers.mockReset();
  prismaMock.auditEvent.create.mockResolvedValue({});
  prismaMock.user.findUnique.mockResolvedValue({ firstName: 'Shiv', lastName: 'Kumar' });
  prismaMock.notification.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'n1', ...data }));
  prismaMock.employeeProfile.findUnique.mockResolvedValue(null);
  prismaMock.employeeProfile.findMany.mockResolvedValue([]);
  prismaMock.teamMembership.findMany.mockResolvedValue([]);
  prismaMock.teamMembership.findUnique.mockResolvedValue(null);
});

describe('giving someone a task', () => {
  const post = (body: unknown) => request(app).post('/api/app/tasks').set(sessionHeaders()).send(body as object);

  it('a manager gives Riya a task; she is notified and lists refresh', async () => {
    asRole('MANAGER');
    prismaMock.task.create.mockResolvedValue(taskRow());
    const res = await post({ title: 'Q4 report', assigneeUserId: OTHER_USER_ID, dueOn: '2027-01-08' });
    expect(res.status).toBe(201);
    expect(prismaMock.task.create.mock.calls[0][0].data).toMatchObject({ organizationId: ORG_ID, assigneeUserId: OTHER_USER_ID, createdByUserId: USER_ID });
    const note = prismaMock.notification.create.mock.calls[0][0].data;
    expect(note).toMatchObject({ userId: OTHER_USER_ID, kind: 'task.assigned', entityId: TASK_ID });
    expect(note.title).toMatch(/gave you a task: Q4 report/);
    expect(emitToUsers).toHaveBeenCalledWith(ORG_ID, expect.anything(), 'task:changed', { taskId: TASK_ID });
  });

  it('a plain member can only give tasks to themselves, their reports and teams they lead', async () => {
    asRole('MEMBER');
    const res = await post({ title: 'Q4 report', assigneeUserId: OTHER_USER_ID });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('CANNOT_ASSIGN');
    expect(prismaMock.task.create).not.toHaveBeenCalled();
  });

  it('a member may give a task to a direct report', async () => {
    asRole('MEMBER');
    prismaMock.employeeProfile.findUnique.mockResolvedValue({ id: 'emp-me' });
    prismaMock.employeeProfile.findMany.mockResolvedValue([{ userId: OTHER_USER_ID }]);
    prismaMock.task.create.mockResolvedValue(taskRow());
    expect((await post({ title: 'Q4 report', assigneeUserId: OTHER_USER_ID })).status).toBe(201);
  });

  it('a task for yourself needs nobody told', async () => {
    asRole('MEMBER');
    prismaMock.task.create.mockResolvedValue(taskRow({ assignee: person(USER_ID, 'Shiv'), assigneeUserId: USER_ID }));
    expect((await post({ title: 'Read the policy', assigneeUserId: USER_ID })).status).toBe(201);
    expect(prismaMock.notification.create).not.toHaveBeenCalled();
  });

  it('a team task’s person must be in that team, and the team in this company', async () => {
    asRole('MANAGER');
    prismaMock.team.findFirst.mockResolvedValue({ id: TEAM_ID });
    prismaMock.teamMembership.findUnique.mockResolvedValue(null);
    const res = await post({ title: 'x', assigneeUserId: OTHER_USER_ID, teamId: TEAM_ID });
    expect(res.body.code).toBe('NOT_IN_TEAM');
    prismaMock.team.findFirst.mockResolvedValue(null);
    expect((await post({ title: 'x', assigneeUserId: OTHER_USER_ID, teamId: TEAM_ID })).status).toBe(400);
  });

  it('validates first (impossible due date, no title, ids from the body)', async () => {
    asRole('MANAGER');
    expect((await post({ title: 'x', assigneeUserId: OTHER_USER_ID, dueOn: '2027-02-30' })).status).toBe(400);
    expect((await post({ title: '  ', assigneeUserId: OTHER_USER_ID })).status).toBe(400);
    expect((await post({ title: 'x', assigneeUserId: OTHER_USER_ID, organizationId: ORG_ID })).status).toBe(400);
    expect(prismaMock.task.create).not.toHaveBeenCalled();
  });

  it('Pimon can’t create tasks directly (only propose)', async () => {
    expect((await request(app).post('/api/app/tasks').set(pimonHeaders()).send({ title: 'x', assigneeUserId: OTHER_USER_ID })).status).toBe(403);
  });
});

describe('seeing tasks', () => {
  it('someone else’s task reads as not found', async () => {
    asRole('MEMBER');
    prismaMock.task.findFirst.mockResolvedValue(taskRow({ assigneeUserId: THIRD, createdByUserId: MANAGER_USER }));
    const res = await request(app).get(`/api/app/tasks/${TASK_ID}`).set(sessionHeaders());
    expect(res.status).toBe(404);
    expect(prismaMock.task.findFirst.mock.calls[0][0].where).toEqual({ id: TASK_ID, organizationId: ORG_ID });
  });

  it('"my tasks" are the ones given to me, in this company', async () => {
    asRole('MEMBER');
    prismaMock.task.findMany.mockResolvedValue([]);
    await request(app).get('/api/app/tasks?view=mine').set(sessionHeaders());
    expect(prismaMock.task.findMany.mock.calls[0][0].where).toMatchObject({ organizationId: ORG_ID, assigneeUserId: USER_ID, status: { in: ['TODO', 'IN_PROGRESS'] } });
  });
});

describe('finishing a task', () => {
  it('the assignee marks it done; whoever gave it and their manager are told', async () => {
    asRole('MEMBER');
    const mine = taskRow({ assignee: person(USER_ID, 'Riya'), assigneeUserId: USER_ID, createdBy: person(THIRD, 'Shiv'), createdByUserId: THIRD });
    prismaMock.task.findFirst.mockResolvedValue(mine);
    prismaMock.task.update.mockResolvedValue({ ...mine, status: 'DONE', completedAt: new Date() });
    prismaMock.employeeProfile.findUnique.mockResolvedValue({ manager: { userId: MANAGER_USER } });
    const res = await request(app).post(`/api/app/tasks/${TASK_ID}/status`).set(sessionHeaders()).send({ status: 'DONE', note: 'Shared in the drive' });
    expect(res.status).toBe(200);
    expect(prismaMock.task.update.mock.calls[0][0].data).toMatchObject({ status: 'DONE', completionNote: 'Shared in the drive' });
    const told = prismaMock.notification.create.mock.calls.map((c: [{ data: { userId: string; kind: string } }]) => c[0].data);
    expect(told.map((n) => n.userId).sort()).toEqual([MANAGER_USER, THIRD].sort());
    expect(told.every((n) => n.kind === 'task.done')).toBe(true);
  });

  it('the assignee can’t cancel a task someone gave them', async () => {
    asRole('MEMBER');
    prismaMock.task.findFirst.mockResolvedValue(taskRow({ assigneeUserId: USER_ID, createdByUserId: THIRD }));
    const res = await request(app).post(`/api/app/tasks/${TASK_ID}/status`).set(sessionHeaders()).send({ status: 'CANCELLED' });
    expect(res.status).toBe(403);
    expect(prismaMock.task.update).not.toHaveBeenCalled();
  });

  it('only the giver (or a manager) edits it', async () => {
    asRole('MEMBER');
    prismaMock.task.findFirst.mockResolvedValue(taskRow({ assigneeUserId: USER_ID, createdByUserId: THIRD }));
    expect((await request(app).patch(`/api/app/tasks/${TASK_ID}`).set(sessionHeaders()).send({ title: 'Easier' })).status).toBe(403);
  });
});

describe('comments', () => {
  it('commenting tells the other side', async () => {
    asRole('MEMBER');
    prismaMock.task.findFirst.mockResolvedValue(taskRow({ assigneeUserId: USER_ID, createdByUserId: THIRD }));
    prismaMock.taskComment.create.mockResolvedValue({ id: 'c1', body: 'Halfway there', createdAt: new Date(), author: person(USER_ID, 'Riya') });
    const res = await request(app).post(`/api/app/tasks/${TASK_ID}/comments`).set(sessionHeaders()).send({ body: 'Halfway there' });
    expect(res.status).toBe(201);
    expect(prismaMock.notification.create.mock.calls[0][0].data).toMatchObject({ userId: THIRD, kind: 'task.comment' });
  });
});

describe('Pimon proposes tasks', () => {
  const propose = (action: string, payload: unknown) =>
    request(app).post('/api/app/approvals').set(pimonHeaders()).send({ action, conversationId: '99999999-9999-4999-8999-999999999999', payload });

  beforeEach(() => {
    prismaMock.approvalRequest.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: 'a1', status: 'PENDING', createdAt: new Date(), updatedAt: new Date(), decidedAt: null, resultEntityId: null, resultText: null, ...data,
    }));
  });

  it('a card for a task the user may give, written by code', async () => {
    asRole('MANAGER');
    const res = await propose('task.create', { title: 'Q4 report', assigneeUserId: OTHER_USER_ID, dueOn: '2027-01-08' });
    expect(res.status).toBe(201);
    const { data } = prismaMock.approvalRequest.create.mock.calls[0][0];
    expect(data.summary).toBe('Give Riya Sharma a task: “Q4 report”');
    expect(data.details[0]).toBe('Due Fri 8 Jan');
    expect(prismaMock.task.create).not.toHaveBeenCalled();
  });

  it('no card for a task the user couldn’t give themselves', async () => {
    asRole('MEMBER');
    const res = await propose('task.create', { title: 'Q4 report', assigneeUserId: OTHER_USER_ID });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/yourself, your direct reports/);
  });
});
