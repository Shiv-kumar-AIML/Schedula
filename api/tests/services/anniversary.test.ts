import request from 'supertest';
import { prismaMock, resetPrismaMock, activeMembership, sessionHeaders, pimonHeaders, ORG_ID, USER_ID } from '../prismaMock';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));

import app from '../../src/index';
import { anniversaryYears } from '../../src/services/AnniversaryService';

// Work anniversaries and the real joining date (D41).

const EMP_ID = '33333333-3333-4333-8333-333333333333';
const asRole = (role: string) => prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership(role));
const row = (over: Record<string, unknown> = {}) => ({
  id: EMP_ID,
  userId: USER_ID,
  employeeCode: null,
  firstName: 'Riya',
  lastName: 'Sharma',
  workEmail: 'riya@mindroots.com',
  designation: null,
  employmentType: 'FULL_TIME',
  status: 'ACTIVE',
  joiningDate: new Date('2021-04-12T00:00:00Z'),
  joiningDateConfirmed: true,
  probationEndsOn: null,
  createdAt: new Date(),
  department: null,
  location: null,
  manager: null,
  membership: null,
  ...over,
});

beforeEach(() => {
  resetPrismaMock();
  prismaMock.organization.findUniqueOrThrow.mockResolvedValue({ timezone: 'Asia/Kolkata' });
});

describe('anniversaryYears', () => {
  it('counts completed years on the same day only', () => {
    expect(anniversaryYears('2021-04-12', '2026-04-12')).toBe(5);
    expect(anniversaryYears('2021-04-12', '2026-04-13')).toBeNull();
    expect(anniversaryYears('2026-04-12', '2026-04-12')).toBeNull();
    expect(anniversaryYears('2025-12-22', '2026-12-22')).toBe(1);
  });

  it('29 February joiners celebrate on 28 February in other years', () => {
    expect(anniversaryYears('2024-02-29', '2025-02-28')).toBe(1);
    expect(anniversaryYears('2024-02-29', '2028-02-29')).toBe(4);
    expect(anniversaryYears('2024-02-29', '2028-02-28')).toBeNull();
  });
});

describe('PUT /employees/me/joining-date', () => {
  const put = (body: unknown, headers = sessionHeaders()) => request(app).put('/api/app/employees/me/joining-date').set(headers).send(body);

  it('a member confirms their real first day once; HR reviews it', async () => {
    asRole('MEMBER');
    prismaMock.employeeProfile.findUnique.mockResolvedValue({ id: EMP_ID, joiningDateConfirmed: false });
    prismaMock.employeeProfile.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.employeeProfile.findUniqueOrThrow.mockResolvedValue(row());
    const res = await put({ joiningDate: '2021-04-12' });
    expect(res.status).toBe(200);
    expect(res.body.employee.joiningDateConfirmed).toBe(true);
    const call = prismaMock.employeeProfile.updateMany.mock.calls[0][0];
    expect(call.where).toMatchObject({ id: EMP_ID, organizationId: ORG_ID, joiningDateConfirmed: false });
    expect(call.data).toMatchObject({ joiningDateConfirmed: true, needsReview: true });
  });

  it('HR confirming their own needs no review', async () => {
    asRole('HR');
    prismaMock.employeeProfile.findUnique.mockResolvedValue({ id: EMP_ID, joiningDateConfirmed: false });
    prismaMock.employeeProfile.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.employeeProfile.findUniqueOrThrow.mockResolvedValue(row());
    expect((await put({ joiningDate: '2019-01-07' })).status).toBe(200);
    expect(prismaMock.employeeProfile.updateMany.mock.calls[0][0].data.needsReview).toBeUndefined();
  });

  it('once confirmed, only HR changes it', async () => {
    asRole('MEMBER');
    prismaMock.employeeProfile.findUnique.mockResolvedValue({ id: EMP_ID, joiningDateConfirmed: true });
    const res = await put({ joiningDate: '2021-04-12' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('HR_OWNS_JOB');
  });

  it('refuses the future, nonsense and extra fields; Pimon can’t write it', async () => {
    asRole('MEMBER');
    expect((await put({ joiningDate: '2999-01-01' })).status).toBe(400);
    expect((await put({ joiningDate: '1900-01-01' })).status).toBe(400);
    expect((await put({ joiningDate: '2021-02-30' })).status).toBe(400);
    expect((await put({ joiningDate: '2021-04-12', userId: USER_ID })).status).toBe(400);
    expect(prismaMock.employeeProfile.updateMany).not.toHaveBeenCalled();
    expect((await put({ joiningDate: '2021-04-12' }, pimonHeaders())).status).toBe(403);
  });
});
