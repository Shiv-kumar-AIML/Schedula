import request from 'supertest';
import { prismaMock, resetPrismaMock, activeMembership, sessionHeaders, pimonHeaders, ORG_ID } from '../prismaMock';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));

import app from '../../src/index';
import { countLeave, creditFor, leaveTypeSchema, leaveYearOf, periodsOf } from '../../src/services/LeaveService';

// The leave rules engine (docs/18_LEAVE.md): credits, leave years, counting days.

const type = (over: Record<string, unknown> = {}) => ({ id: 't', accrual: 'MONTHLY', annualAllowance: 12, prorate: true, carryForwardMax: 0, unlimited: false, ...over }) as never;

beforeEach(() => {
  resetPrismaMock();
  prismaMock.holiday.findMany.mockResolvedValue([]);
  prismaMock.leaveRequest.findMany.mockResolvedValue([]);
});

describe('leave years and periods', () => {
  it('a leave year is named by the year it starts in', () => {
    expect(leaveYearOf('2027-03-31', 4)).toBe(2026);
    expect(leaveYearOf('2027-04-01', 4)).toBe(2027);
    expect(leaveYearOf('2027-12-31', 1)).toBe(2027);
  });

  it('quarters follow the leave year, across the calendar year', () => {
    expect(periodsOf(2026, 10, 3).map((p) => [p.start, p.end])).toEqual([
      ['2026-10-01', '2026-12-31'],
      ['2027-01-01', '2027-03-31'],
      ['2027-04-01', '2027-06-30'],
      ['2027-07-01', '2027-09-30'],
    ]);
  });
});

describe('credits', () => {
  const months = periodsOf(2027, 1, 1);
  const quarters = periodsOf(2027, 1, 3);

  it('1 a month', () => {
    expect(months.map((p) => creditFor(type(), p, 1, '2020-01-01', null))).toEqual(Array(12).fill(1));
  });

  it('15 a year by quarter adds up to exactly 15, in half days', () => {
    const credits = quarters.map((p) => creditFor(type({ annualAllowance: 15 }), p, 3, '2020-01-01', null));
    expect(credits.reduce((a, b) => a + b, 0)).toBe(15);
    expect(credits.every((c) => Number.isInteger(c * 2))).toBe(true);
  });

  it('a joiner gets a share of the period, counting their month only if they joined by the 15th', () => {
    expect(creditFor(type({ annualAllowance: 12 }), quarters[0]!, 3, '2027-02-10', null)).toBe(2);
    expect(creditFor(type({ annualAllowance: 12 }), quarters[0]!, 3, '2027-02-20', null)).toBe(1);
    expect(creditFor(type({ annualAllowance: 12, prorate: false }), quarters[0]!, 3, '2027-02-20', null)).toBe(3);
    expect(creditFor(type(), months[5]!, 1, '2027-06-20', null)).toBe(0);
  });

  it('nothing before joining or after leaving', () => {
    expect(creditFor(type(), months[0]!, 1, '2027-03-01', null)).toBe(0);
    expect(creditFor(type(), months[6]!, 1, '2020-01-01', '2027-06-30')).toBe(0);
  });
});

describe('counting days', () => {
  const emp = { id: 'e', locationId: null };
  const weekend = [0, 6];
  // 2027-01-08 is a Friday, 2027-01-11 a Monday.

  it('weekends don’t count; the sandwich rule counts them between leave days', async () => {
    expect((await countLeave(ORG_ID, weekend, emp, { sandwich: false }, { startDate: '2027-01-08', endDate: '2027-01-11', startHalf: false, endHalf: false })).days).toBe(2);
    const s = await countLeave(ORG_ID, weekend, emp, { sandwich: true }, { startDate: '2027-01-08', endDate: '2027-01-11', startHalf: false, endHalf: false });
    expect(s).toMatchObject({ days: 4, sandwichDays: 2 });
  });

  it('a range that starts or ends on the weekend isn’t sandwiched there', async () => {
    const s = await countLeave(ORG_ID, weekend, emp, { sandwich: true }, { startDate: '2027-01-09', endDate: '2027-01-12', startHalf: false, endHalf: false });
    expect(s).toMatchObject({ days: 2, sandwichDays: 0 });
  });

  it('Monday after an approved Friday picks up the weekend', async () => {
    prismaMock.leaveRequest.findMany.mockResolvedValue([{ startDate: new Date('2027-01-08T00:00:00Z'), endDate: new Date('2027-01-08T00:00:00Z'), startHalf: false, endHalf: false }]);
    const s = await countLeave(ORG_ID, weekend, emp, { sandwich: true }, { startDate: '2027-01-11', endDate: '2027-01-11', startHalf: false, endHalf: false });
    expect(s).toMatchObject({ days: 3, sandwichDays: 2 });
  });

  it('…but not when Friday was a half day ending at lunch', async () => {
    prismaMock.leaveRequest.findMany.mockResolvedValue([{ startDate: new Date('2027-01-08T00:00:00Z'), endDate: new Date('2027-01-08T00:00:00Z'), startHalf: false, endHalf: true }]);
    const s = await countLeave(ORG_ID, weekend, emp, { sandwich: true }, { startDate: '2027-01-11', endDate: '2027-01-11', startHalf: false, endHalf: false });
    expect(s).toMatchObject({ days: 1, sandwichDays: 0 });
  });

  it('holidays don’t count, and half days are 0.5', async () => {
    prismaMock.holiday.findMany.mockResolvedValue([{ date: new Date('2027-01-26T00:00:00Z'), name: 'Republic Day' }]);
    const s = await countLeave(ORG_ID, weekend, emp, { sandwich: false }, { startDate: '2027-01-25', endDate: '2027-01-27', startHalf: true, endHalf: false });
    expect(s.days).toBe(1.5);
    expect(s.offDays).toEqual([{ day: '2027-01-26', why: 'Republic Day' }]);
  });

  it('only off days → nothing to take', async () => {
    await expect(countLeave(ORG_ID, weekend, emp, { sandwich: false }, { startDate: '2027-01-09', endDate: '2027-01-10', startHalf: false, endHalf: false })).rejects.toThrow(/already off/);
  });
});

describe('leave type rules', () => {
  it('a limit needs both days and a period; credited leave needs an allowance', () => {
    expect(leaveTypeSchema.safeParse({ name: 'Casual', code: 'CL', annualAllowance: 12, limitDays: 2 }).success).toBe(false);
    expect(leaveTypeSchema.safeParse({ name: 'Casual', code: 'CL', annualAllowance: 12, limitDays: 2, limitPeriod: 'MONTH' }).success).toBe(true);
    expect(leaveTypeSchema.safeParse({ name: 'Casual', code: 'CL' }).success).toBe(false);
    expect(leaveTypeSchema.safeParse({ name: 'Loss of pay', code: 'LOP', unlimited: true }).success).toBe(true);
    expect(leaveTypeSchema.safeParse({ name: 'Comp off', code: 'CO', accrual: 'MANUAL' }).success).toBe(true);
    expect(leaveTypeSchema.safeParse({ name: 'Odd', code: 'OD', annualAllowance: 1.25 }).success).toBe(false);
  });
});

describe('routes', () => {
  it('a member can’t add leave types', async () => {
    prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership('MEMBER'));
    const res = await request(app).post('/api/app/leave/types').set(sessionHeaders()).send({ name: 'Casual', code: 'CL', annualAllowance: 12 });
    expect(res.status).toBe(403);
    expect(prismaMock.leaveType.create).not.toHaveBeenCalled();
  });

  it('HR adds one, scoped to the company', async () => {
    prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership('HR'));
    prismaMock.leaveType.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 't1', archivedAt: null, ...data }));
    const res = await request(app).post('/api/app/leave/types').set(sessionHeaders()).send({ name: 'Loss of pay', code: 'lop', unlimited: true, annualAllowance: 30 });
    expect(res.status).toBe(201);
    const data = prismaMock.leaveType.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ organizationId: ORG_ID, code: 'LOP', unlimited: true, annualAllowance: 0, accrual: 'MANUAL' });
  });

  it('Pimon can’t apply for leave directly — only through a card', async () => {
    prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership('MEMBER'));
    const res = await request(app)
      .post('/api/app/leave/requests')
      .set(pimonHeaders())
      .send({ leaveTypeId: '99999999-9999-4999-8999-999999999999', startDate: '2027-01-08', endDate: '2027-01-08' });
    expect(res.status).toBe(403);
  });
});
