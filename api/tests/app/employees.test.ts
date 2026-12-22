import request from 'supertest';
import { prismaMock, resetPrismaMock, activeMembership, sessionHeaders, pimonHeaders, ORG_ID, USER_ID, OTHER_USER_ID, TEAM_ID } from '../prismaMock';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));

import app from '../../src/index';

const EMP_ID = '66666666-6666-4666-8666-666666666666';
const MANAGER_ID = '77777777-7777-4777-8777-777777777777';
const DEPT_ID = '88888888-8888-4888-8888-888888888888';

const asRole = (role: string) => prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership(role));

const employeeRow = (overrides: Record<string, unknown> = {}) => ({
  id: EMP_ID,
  userId: null,
  employeeCode: 'EMP-0142',
  firstName: 'Riya',
  lastName: 'Sharma',
  workEmail: 'riya@mindroots.com',
  designation: 'Frontend Engineer',
  employmentType: 'FULL_TIME',
  status: 'INVITED',
  joiningDate: new Date('2027-01-04T00:00:00Z'),
  probationEndsOn: null,
  createdAt: new Date(),
  department: null,
  location: null,
  manager: null,
  membership: null,
  ...overrides,
});

const newEmployee = { firstName: 'Riya', lastName: 'Sharma', workEmail: 'Riya@MindRoots.com', joiningDate: '2027-01-04', teamIds: [TEAM_ID] };

beforeEach(() => {
  resetPrismaMock();
  prismaMock.organization.findUnique.mockResolvedValue({ emailDomain: 'mindroots.com' });
  prismaMock.employeeProfile.findUnique.mockResolvedValue(null);
  prismaMock.employeeProfile.findFirst.mockResolvedValue(null);
  prismaMock.team.count.mockResolvedValue(1);
  prismaMock.auditEvent.create.mockResolvedValue({});
});

describe('POST /api/app/employees (HR adds an employee + joining link)', () => {
  const post = (body: unknown) => request(app).post('/api/app/employees').set(sessionHeaders()).send(body as object);

  it('creates the record, a single-use link for the work email and the teams, in one go', async () => {
    asRole('HR');
    prismaMock.employeeProfile.create.mockResolvedValue(employeeRow());
    prismaMock.invitation.create.mockResolvedValue({ id: 'inv-1', expiresAt: new Date() });
    prismaMock.invitationTeam.createMany.mockResolvedValue({ count: 1 });

    const res = await post(newEmployee);

    expect(res.status).toBe(201);
    expect(res.body.url).toMatch(/\/invite\/[A-Za-z0-9_-]{40,}$/);
    const created = prismaMock.employeeProfile.create.mock.calls[0][0].data;
    expect(created).toMatchObject({ organizationId: ORG_ID, workEmail: 'riya@mindroots.com', status: 'INVITED' });
    expect(prismaMock.invitation.create.mock.calls[0][0].data).toMatchObject({ organizationId: ORG_ID, employeeId: EMP_ID, email: 'riya@mindroots.com', role: 'MEMBER' });
    // Only the hash of the token is stored.
    expect(prismaMock.invitation.create.mock.calls[0][0].data.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(prismaMock.invitationTeam.createMany.mock.calls[0][0].data).toEqual([{ organizationId: ORG_ID, invitationId: 'inv-1', teamId: TEAM_ID }]);
  });

  it('is only for people admins', async () => {
    asRole('MANAGER');
    expect((await post(newEmployee)).status).toBe(403);
    asRole('MEMBER');
    expect((await post(newEmployee)).status).toBe(403);
  });

  it('refuses another domain, a team from another company, and a taken email or code', async () => {
    asRole('HR');
    expect((await post({ ...newEmployee, workEmail: 'riya@gmail.com' })).body.code).toBe('DOMAIN_MISMATCH');

    prismaMock.team.count.mockResolvedValue(0); // the team id isn't in THIS company
    expect((await post(newEmployee)).status).toBe(400);
    prismaMock.team.count.mockResolvedValue(1);

    prismaMock.employeeProfile.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    expect((await post(newEmployee)).status).toBe(409);
    prismaMock.employeeProfile.findUnique.mockResolvedValue(null);

    prismaMock.employeeProfile.findFirst.mockResolvedValue({ id: 'someone' });
    expect((await post({ ...newEmployee, employeeCode: 'emp-0001' })).body.code).toBe('CODE_TAKEN');
    expect(prismaMock.employeeProfile.create).not.toHaveBeenCalled();
  });

  it('validates before touching anything', async () => {
    asRole('HR');
    expect((await post({ ...newEmployee, joiningDate: '2027-02-31' })).status).toBe(400);
    expect((await post({ ...newEmployee, organizationId: ORG_ID })).status).toBe(400); // never from the body
    expect((await post({ ...newEmployee, probationEndsOn: '2026-12-01' })).status).toBe(400);
    expect((await post({ ...newEmployee, role: 'OWNER' })).status).toBe(400);
    expect(prismaMock.employeeProfile.create).not.toHaveBeenCalled();
  });

  it('only the owner can add an admin', async () => {
    asRole('HR');
    expect((await post({ ...newEmployee, role: 'ADMIN' })).status).toBe(403);
  });

  it('Pimon (internal key) cannot add employees directly', async () => {
    const res = await request(app).post('/api/app/employees').set(pimonHeaders()).send(newEmployee);
    expect(res.status).toBe(403);
  });
});

describe('GET /api/app/employees (directory)', () => {
  it('lists this company only, and shows joining-link state only to people admins', async () => {
    asRole('MEMBER');
    prismaMock.employeeProfile.findMany.mockResolvedValue([employeeRow()]);
    const res = await request(app).get('/api/app/employees').set(sessionHeaders());
    expect(res.status).toBe(200);
    const args = prismaMock.employeeProfile.findMany.mock.calls[0][0];
    expect(args.where.organizationId).toBe(ORG_ID);
    expect(args.select.invitations).toBe(false);
    expect(res.body.employees[0].invite).toBeUndefined();
    expect(res.body.canManage).toBe(false);
  });

  it('gives HR the link state', async () => {
    asRole('HR');
    prismaMock.employeeProfile.findMany.mockResolvedValue([{ ...employeeRow(), invitations: [{ id: 'i', expiresAt: new Date(Date.now() - 1000), revokedAt: null }] }]);
    const res = await request(app).get('/api/app/employees').set(sessionHeaders());
    expect(res.body.employees[0].invite.state).toBe('expired');
  });
});

describe('GET /api/app/employees/:id (personal details)', () => {
  it('shows personal details to the person themselves', async () => {
    asRole('MEMBER');
    prismaMock.employeeProfile.findFirst.mockResolvedValue(employeeRow({ userId: USER_ID, status: 'ACTIVE' }));
    prismaMock.employeePersonal.findFirst.mockResolvedValue({ phone: '+91 98765 43210', dateOfBirth: null, skills: [] });
    const res = await request(app).get(`/api/app/employees/${EMP_ID}`).set(sessionHeaders());
    expect(res.body.personal.phone).toBe('+91 98765 43210');
  });

  it('never to a colleague', async () => {
    asRole('MANAGER');
    prismaMock.employeeProfile.findFirst.mockResolvedValue(employeeRow({ userId: OTHER_USER_ID, status: 'ACTIVE' }));
    const res = await request(app).get(`/api/app/employees/${EMP_ID}`).set(sessionHeaders());
    expect(res.status).toBe(200);
    expect(res.body.personal).toBeUndefined();
    expect(prismaMock.employeePersonal.findFirst).not.toHaveBeenCalled();
  });

  it("another company's employee reads as not found", async () => {
    asRole('HR');
    prismaMock.employeeProfile.findFirst.mockResolvedValue(null);
    const res = await request(app).get(`/api/app/employees/${EMP_ID}`).set(sessionHeaders());
    expect(res.status).toBe(404);
    expect(prismaMock.employeeProfile.findFirst.mock.calls[0][0].where).toEqual({ id: EMP_ID, organizationId: ORG_ID });
  });
});

describe('PATCH /api/app/employees/:id', () => {
  it('refuses a reporting loop', async () => {
    asRole('HR');
    // EMP reports to nobody; MANAGER reports to EMP → making MANAGER the manager of EMP is a loop.
    prismaMock.employeeProfile.findFirst.mockImplementation(async (args: { where: { id: string }; select: Record<string, unknown> }) => {
      if (args.where.id === EMP_ID) return { id: EMP_ID, joiningDate: new Date('2025-01-01'), managerId: null };
      if (args.where.id === MANAGER_ID) return { id: MANAGER_ID, managerId: EMP_ID };
      return null;
    });
    const res = await request(app).patch(`/api/app/employees/${EMP_ID}`).set(sessionHeaders()).send({ managerId: MANAGER_ID });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('MANAGER_LOOP');
    expect(prismaMock.employeeProfile.update).not.toHaveBeenCalled();
  });

  it('is only for people admins', async () => {
    asRole('MEMBER');
    expect((await request(app).patch(`/api/app/employees/${EMP_ID}`).set(sessionHeaders()).send({ designation: 'CTO' })).status).toBe(403);
  });
});

describe('PUT /api/app/employees/me/personal', () => {
  it('validates phone numbers and dates, then saves to your own record', async () => {
    asRole('MEMBER');
    prismaMock.employeeProfile.findUnique.mockResolvedValue({ id: EMP_ID });
    prismaMock.employeePersonal.upsert.mockResolvedValue({ phone: '+91 98765 43210', emergencyContactPhone: '98765 43211', dateOfBirth: new Date('1998-05-02T00:00:00Z'), skills: [] });
    const put = (body: unknown) => request(app).put('/api/app/employees/me/personal').set(sessionHeaders()).send(body as object);

    expect((await put({ emergencyContactPhone: '98xxx' })).status).toBe(400);
    expect((await put({ dateOfBirth: '2999-01-01' })).status).toBe(400);
    expect((await put({ employeeId: EMP_ID })).status).toBe(400); // can't aim at someone else's record

    const res = await put({ phone: '+91 98765 43210', emergencyContactPhone: '98765 43211', dateOfBirth: '1998-05-02' });
    expect(res.status).toBe(200);
    expect(res.body.personal.dateOfBirth).toBe('1998-05-02');
    expect(prismaMock.employeePersonal.upsert.mock.calls[0][0].where).toEqual({ employeeId: EMP_ID });
  });
});

describe('joining link — resend and cancel', () => {
  it('resending voids the old link and keeps the teams', async () => {
    asRole('HR');
    prismaMock.employeeProfile.findFirst.mockResolvedValue({ id: EMP_ID, status: 'INVITED', workEmail: 'riya@mindroots.com' });
    prismaMock.invitation.findFirst.mockResolvedValue({ role: 'MEMBER', teams: [{ teamId: TEAM_ID }] });
    prismaMock.invitation.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.invitation.create.mockResolvedValue({ id: 'inv-2', expiresAt: new Date() });
    prismaMock.invitationTeam.createMany.mockResolvedValue({ count: 1 });
    const res = await request(app).post(`/api/app/employees/${EMP_ID}/joining-link`).set(sessionHeaders());
    expect(res.status).toBe(201);
    expect(prismaMock.invitation.updateMany.mock.calls[0][0]).toMatchObject({ where: { organizationId: ORG_ID, employeeId: EMP_ID, acceptedAt: null, revokedAt: null } });
    expect(prismaMock.invitationTeam.createMany.mock.calls[0][0].data[0].teamId).toBe(TEAM_ID);
  });

  it('cannot resend for someone who already joined', async () => {
    asRole('HR');
    prismaMock.employeeProfile.findFirst.mockResolvedValue({ id: EMP_ID, status: 'ACTIVE', workEmail: 'riya@mindroots.com' });
    expect((await request(app).post(`/api/app/employees/${EMP_ID}/joining-link`).set(sessionHeaders())).status).toBe(409);
  });
});

describe('GET /api/app/employees/next-code', () => {
  it('continues the company’s own pattern', async () => {
    asRole('HR');
    prismaMock.employeeProfile.findMany.mockResolvedValue([{ employeeCode: 'EMP-0009' }, { employeeCode: 'EMP-0141' }, { employeeCode: 'contractor' }]);
    const res = await request(app).get('/api/app/employees/next-code').set(sessionHeaders());
    expect(res.body.code).toBe('EMP-0142');
  });
});

describe('company structure', () => {
  it('refuses putting a department inside its own child', async () => {
    asRole('HR');
    const CHILD = '99999999-9999-4999-8999-999999999999';
    prismaMock.department.findFirst.mockImplementation(async (args: { where: { id: string } }) => {
      if (args.where.id === DEPT_ID) return { id: DEPT_ID, parentId: null };
      if (args.where.id === CHILD) return { id: CHILD, parentId: DEPT_ID };
      return null;
    });
    const res = await request(app).patch(`/api/app/company/departments/${DEPT_ID}`).set(sessionHeaders()).send({ parentId: CHILD });
    expect(res.body.code).toBe('DEPARTMENT_LOOP');
  });

  it('won’t delete a department that still has people', async () => {
    asRole('HR');
    prismaMock.department.findFirst.mockResolvedValue({ name: 'Engineering', _count: { employees: 3, children: 0 } });
    const res = await request(app).delete(`/api/app/company/departments/${DEPT_ID}`).set(sessionHeaders());
    expect(res.status).toBe(409);
    expect(prismaMock.department.delete).not.toHaveBeenCalled();
  });
});

describe('notifications', () => {
  it('only ever reads and marks your own', async () => {
    asRole('MEMBER');
    prismaMock.notification.findMany.mockResolvedValue([]);
    prismaMock.notification.count.mockResolvedValue(0);
    prismaMock.notification.updateMany.mockResolvedValue({ count: 2 });
    await request(app).get('/api/app/notifications').set(sessionHeaders());
    expect(prismaMock.notification.findMany.mock.calls[0][0].where).toEqual({ organizationId: ORG_ID, userId: USER_ID });
    const res = await request(app).post('/api/app/notifications/read').set(sessionHeaders()).send({});
    expect(res.body.updated).toBe(2);
    expect(prismaMock.notification.updateMany.mock.calls[0][0].where).toMatchObject({ organizationId: ORG_ID, userId: USER_ID, readAt: null });
  });
});

describe('company join links (D37)', () => {
  it('HR makes a link that asks joiners for their details; the URL comes back once', async () => {
    asRole('HR');
    prismaMock.invitation.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'link-1', useCount: 0, createdAt: new Date(), ...data }));
    const res = await request(app).post('/api/app/employees/join-links').set(sessionHeaders()).send({ label: 'Engineering — Jan batch', maxUses: 40 });
    expect(res.status).toBe(201);
    expect(res.body.url).toMatch(/\/invite\/[A-Za-z0-9_-]{40,}$/);
    const data = prismaMock.invitation.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ organizationId: ORG_ID, email: null, collectProfile: true, maxUses: 40, label: 'Engineering — Jan batch', role: 'MEMBER' });
    expect(data.tokenHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('a link works at most 3 days and everyone joins as a member', async () => {
    asRole('HR');
    prismaMock.invitation.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'link-2', useCount: 0, createdAt: new Date(), ...data }));
    expect((await request(app).post('/api/app/employees/join-links').set(sessionHeaders()).send({ expiresInDays: 7 })).status).toBe(400);
    const res = await request(app).post('/api/app/employees/join-links').set(sessionHeaders()).send({});
    expect(res.status).toBe(201);
    const data = prismaMock.invitation.create.mock.calls[0][0].data;
    expect(data.role).toBe('MEMBER');
    expect(data.label).toMatch(/^Join link · /);
    const days = (data.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(2.9);
    expect(days).toBeLessThanOrEqual(3);
  });

  it('only people admins make links, and the role can’t be admin', async () => {
    asRole('MANAGER');
    expect((await request(app).post('/api/app/employees/join-links').set(sessionHeaders()).send({ label: 'x' })).status).toBe(403);
    asRole('HR');
    expect((await request(app).post('/api/app/employees/join-links').set(sessionHeaders()).send({ label: 'x', role: 'ADMIN' })).status).toBe(400);
  });

  it('a joiner fills in their own job details only while HR hasn’t reviewed them', async () => {
    asRole('MEMBER');
    prismaMock.employeeProfile.findUnique.mockResolvedValue({ id: EMP_ID, needsReview: false, joinedViaInvitationId: null });
    const put = (body: unknown) => request(app).put('/api/app/employees/me/job').set(sessionHeaders()).send(body as object);
    expect((await put({ designation: 'CTO' })).body.code).toBe('HR_OWNS_JOB');

    prismaMock.employeeProfile.findUnique.mockResolvedValue({ id: EMP_ID, needsReview: true, joinedViaInvitationId: 'link-1' });
    prismaMock.employeeProfile.update.mockResolvedValue(employeeRow({ status: 'ACTIVE', needsReview: true, joinedVia: { label: 'Eng' }, designation: 'Backend Engineer' }));
    prismaMock.teamMembership.upsert.mockResolvedValue({});
    const res = await put({ designation: 'Backend Engineer', teamIds: [TEAM_ID] });
    expect(res.status).toBe(200);
    expect(res.body.employee.needsReview).toBe(true);
    expect(prismaMock.teamMembership.upsert.mock.calls[0][0].create).toMatchObject({ teamId: TEAM_ID, userId: USER_ID, role: 'MEMBER' });
    // A team from another company is refused before anything is saved.
    prismaMock.team.count.mockResolvedValue(0);
    prismaMock.employeeProfile.update.mockClear();
    expect((await put({ teamIds: [TEAM_ID] })).status).toBe(400);
    expect(prismaMock.employeeProfile.update).not.toHaveBeenCalled();
  });

  it('HR confirms the self-entered details; another company’s person reads as not found', async () => {
    asRole('HR');
    prismaMock.employeeProfile.updateMany.mockResolvedValue({ count: 1 });
    expect((await request(app).post(`/api/app/employees/${EMP_ID}/review`).set(sessionHeaders())).status).toBe(200);
    expect(prismaMock.employeeProfile.updateMany.mock.calls[0][0].where).toEqual({ id: EMP_ID, organizationId: ORG_ID, needsReview: true });
    prismaMock.employeeProfile.updateMany.mockResolvedValue({ count: 0 });
    prismaMock.employeeProfile.findFirst.mockResolvedValue(null);
    expect((await request(app).post(`/api/app/employees/${EMP_ID}/review`).set(sessionHeaders())).status).toBe(404);
  });
});

describe('joining through a capped link', () => {
  const linkInvite = (overrides: Record<string, unknown> = {}) => ({
    id: 'link-1', organizationId: ORG_ID, email: null, role: 'MEMBER', invitedById: OTHER_USER_ID, employeeId: null,
    expiresAt: new Date(Date.now() + 86_400_000), acceptedAt: null, revokedAt: null, label: 'Eng', maxUses: 2, useCount: 1, collectProfile: true,
    organization: { id: ORG_ID, name: 'Mindroots', isActive: true, emailDomain: 'mindroots.com' },
    ...overrides,
  });
  const accept = () => request(app).post('/api/app/invitations/accept').set('Cookie', `skedula_access_token=${require('../../src/utils/sessionToken').signAccessToken({ sub: USER_ID, org: null })}; XSRF-TOKEN=t`).set('X-XSRF-TOKEN', 't').send({ token: 'a'.repeat(43) });

  beforeEach(() => {
    prismaMock.user.findUnique.mockResolvedValue({ id: USER_ID, email: 'asha@mindroots.com', isActive: true });
    prismaMock.organizationMembership.findUnique.mockResolvedValue(null);
    prismaMock.organizationMembership.create.mockResolvedValue({});
    prismaMock.userSession.create.mockResolvedValue({});
  });

  it('takes a seat, joins and is marked for HR’s review', async () => {
    prismaMock.invitation.findUnique.mockResolvedValue(linkInvite());
    prismaMock.employeeProfile.update.mockResolvedValue({});
    await accept();
    expect(prismaMock.invitation.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'link-1', useCount: 1, revokedAt: null }, data: { useCount: { increment: 1 } } });
    expect(prismaMock.employeeProfile.update.mock.calls.at(-1)[0].data).toEqual({ needsReview: true, joinedViaInvitationId: 'link-1' });
  });

  it('a full link refuses before anyone joins', async () => {
    prismaMock.invitation.findUnique.mockResolvedValue(linkInvite({ useCount: 2 }));
    const res = await accept();
    expect(res.status).toBe(410);
    expect(res.body.message).toMatch(/as many people as it allows/);
    expect(prismaMock.organizationMembership.create).not.toHaveBeenCalled();
  });

  it('losing the race for the last seat joins nobody', async () => {
    prismaMock.invitation.findUnique.mockResolvedValue(linkInvite());
    prismaMock.invitation.updateMany.mockResolvedValue({ count: 0 });
    const res = await accept();
    expect(res.status).toBe(410);
    expect(prismaMock.organizationMembership.create).not.toHaveBeenCalled();
  });
});
