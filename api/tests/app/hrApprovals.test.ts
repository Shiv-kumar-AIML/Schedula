import request from 'supertest';
import { prismaMock, resetPrismaMock, activeMembership, pimonHeaders, sessionHeaders, USER_ID, ORG_ID, TEAM_ID } from '../prismaMock';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));
jest.mock('../../src/realtime/socket', () => ({ emitToUsers: jest.fn() }));

import app from '../../src/index';
import { hashOf } from '../../src/services/ApprovalService';

const APPROVAL_ID = '88888888-8888-4888-8888-888888888888';
const CONVERSATION_ID = '99999999-9999-4999-8999-999999999999';
const EMP_ID = '66666666-6666-4666-8666-666666666666';

const newHire = { firstName: 'Riya', lastName: 'Sharma', workEmail: 'riya@mindroots.com', joiningDate: '2027-01-04', teamIds: [TEAM_ID] };
const propose = (action: string, payload: unknown) => request(app).post('/api/app/approvals').set(pimonHeaders()).send({ action, conversationId: CONVERSATION_ID, payload });

/** The requester's role as read by the auth middleware (findUnique) and by the action's own check (findFirst). */
const requesterIs = (role: string) => {
  prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership(role));
  prismaMock.organizationMembership.findFirst.mockResolvedValue({ role });
};

beforeEach(() => {
  resetPrismaMock();
  prismaMock.organization.findUnique.mockResolvedValue({ emailDomain: 'mindroots.com', timezone: 'Asia/Kolkata' });
  prismaMock.employeeProfile.findUnique.mockResolvedValue(null);
  prismaMock.employeeProfile.findFirst.mockResolvedValue(null);
  prismaMock.team.count.mockResolvedValue(1);
  prismaMock.team.findMany.mockResolvedValue([{ name: 'Dev Team' }]);
  prismaMock.auditEvent.create.mockResolvedValue({});
  prismaMock.approvalRequest.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    id: APPROVAL_ID, status: 'PENDING', createdAt: new Date(), updatedAt: new Date(), decidedAt: null, resultEntityId: null, resultText: null, ...data,
  }));
});

describe('Pimon proposes HR changes', () => {
  it('adding an employee: checked with the requester’s role, described by code, nothing created', async () => {
    requesterIs('HR');
    const res = await propose('employee.create', newHire);
    expect(res.status).toBe(201);
    const { data } = prismaMock.approvalRequest.create.mock.calls[0][0];
    expect(data.summary).toBe('Add Riya Sharma and make their joining link');
    expect(data.details.join(' | ')).toMatch(/Work email: riya@mindroots.com/);
    expect(data.details.join(' | ')).toMatch(/Teams: Dev Team/);
    expect(prismaMock.employeeProfile.create).not.toHaveBeenCalled();
    expect(prismaMock.invitation.create).not.toHaveBeenCalled();
  });

  it('Pimon can’t propose what the person couldn’t do themselves', async () => {
    requesterIs('MEMBER');
    const res = await propose('employee.create', newHire);
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/Only HR, admins and the owner/);
    expect(prismaMock.approvalRequest.create).not.toHaveBeenCalled();
  });

  it('the same rules as the form: domain, impossible dates, unknown fields', async () => {
    requesterIs('HR');
    expect((await propose('employee.create', { ...newHire, workEmail: 'riya@gmail.com' })).body.message).toMatch(/@mindroots.com/);
    expect((await propose('employee.create', { ...newHire, joiningDate: '2027-02-31' })).status).toBe(400);
    expect((await propose('employee.create', { ...newHire, organizationId: ORG_ID })).status).toBe(400);
    expect(prismaMock.approvalRequest.create).not.toHaveBeenCalled();
  });

  it('department, office, settings and teams are proposable; unknown actions are not', async () => {
    requesterIs('HR');
    expect((await propose('department.create', { name: 'Engineering' })).status).toBe(201);
    expect((await propose('location.create', { name: 'Bengaluru' })).status).toBe(201);
    expect((await propose('company.settings', { leaveYearStartMonth: 4 })).status).toBe(201);
    expect((await propose('company.settings', { leaveYearStartMonth: 13 })).status).toBe(400);
    expect((await propose('employee.delete', { employeeId: EMP_ID })).status).toBe(400);
  });
});

describe('confirming', () => {
  const pendingCreate = () => {
    const payload = { ...newHire, lastName: 'Sharma', employmentType: 'FULL_TIME', role: 'MEMBER' };
    return {
      id: APPROVAL_ID, organizationId: ORG_ID, requesterId: USER_ID, conversationId: CONVERSATION_ID, action: 'employee.create', payload,
      payloadHash: hashOf('employee.create', payload), summary: 's', details: [], status: 'PENDING', expiresAt: new Date(Date.now() + 600_000),
      decidedAt: null, resultEntityId: null, resultText: null, createdAt: new Date(), updatedAt: new Date(),
    };
  };

  it('runs it once and hands the joining link back only in the response — never stored', async () => {
    requesterIs('HR');
    prismaMock.approvalRequest.findFirst.mockResolvedValue(pendingCreate());
    prismaMock.approvalRequest.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.approvalRequest.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...pendingCreate(), ...data }));
    prismaMock.employeeProfile.create.mockResolvedValue({
      id: EMP_ID, userId: null, employeeCode: null, firstName: 'Riya', lastName: 'Sharma', workEmail: 'riya@mindroots.com', designation: null,
      employmentType: 'FULL_TIME', status: 'INVITED', joiningDate: new Date('2027-01-04T00:00:00Z'), probationEndsOn: null, createdAt: new Date(),
      department: null, location: null, manager: null, membership: null,
    });
    prismaMock.invitation.create.mockResolvedValue({ id: 'inv-1', expiresAt: new Date() });
    prismaMock.invitationTeam.createMany.mockResolvedValue({ count: 1 });

    const res = await request(app).post(`/api/app/approvals/${APPROVAL_ID}/approve`).set(sessionHeaders());

    expect(res.status).toBe(200);
    expect(res.body.approval.status).toBe('APPROVED');
    expect(res.body.reveal.url).toMatch(/\/invite\/[A-Za-z0-9_-]{40,}$/);
    // What's saved on the approval (which Pimon can read) has no link in it.
    const saved = prismaMock.approvalRequest.update.mock.calls.at(-1)[0].data;
    expect(JSON.stringify(saved)).not.toContain('/invite/');
  });

  it('a rule that fails at confirm time fails the approval with its own words', async () => {
    requesterIs('HR');
    prismaMock.approvalRequest.findFirst.mockResolvedValue(pendingCreate());
    prismaMock.approvalRequest.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.approvalRequest.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...pendingCreate(), ...data }));
    // Someone added her by hand in the meantime.
    prismaMock.employeeProfile.findUnique.mockResolvedValue({ status: 'INVITED' });
    const res = await request(app).post(`/api/app/approvals/${APPROVAL_ID}/approve`).set(sessionHeaders());
    expect(res.status).toBe(409);
    expect(res.body.approval.status).toBe('FAILED');
    expect(res.body.message).toMatch(/already have a joining link/);
    expect(prismaMock.employeeProfile.create).not.toHaveBeenCalled();
  });
});
