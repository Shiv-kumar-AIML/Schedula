import type { EmploymentType } from './employee'

// Leave (docs/18_LEAVE.md). Every rule is set by the company's HR and checked by the API.
export type LeaveAccrual = 'YEARLY_UPFRONT' | 'MONTHLY' | 'QUARTERLY' | 'HALF_YEARLY' | 'MANUAL'
export type LeavePeriod = 'MONTH' | 'QUARTER' | 'HALF_YEAR' | 'YEAR'
export type LeaveStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'
export type LeaveView = 'mine' | 'approvals' | 'team' | 'all'

export interface LeaveTypeRules {
  name: string
  code: string
  description: string | null
  color: string | null
  isPaid: boolean
  unlimited: boolean
  annualAllowance: number
  accrual: LeaveAccrual
  prorate: boolean
  carryForwardMax: number
  allowedDuringProbation: boolean
  minTenureDays: number
  employmentTypes: EmploymentType[]
  noticeDays: number
  allowHalfDay: boolean
  maxConsecutiveDays: number | null
  limitDays: number | null
  limitPeriod: LeavePeriod | null
  allowNegative: boolean
  sandwich: boolean
  requiresApproval: boolean
}

export interface LeaveType extends LeaveTypeRules {
  id: string
  archived: boolean
}

export interface LeaveBalance {
  leaveType: { id: string; name: string; code: string; color: string | null; unlimited: boolean; isPaid: boolean }
  leaveYear: number
  credited: number
  carriedForward: number
  used: number
  pending: number
  balance: number
  available: number
  nextCredit: { on: string; days: number } | null
  why: string | null
}

export interface LeaveBalances {
  employee: { id: string; name: string; joiningDate: string; onProbationUntil: string | null }
  leaveYear: { year: number; start: string; end: string }
  balances: LeaveBalance[]
}

export interface LeaveQuote {
  days: number
  sandwichDays: number
  workingDays: number
  offDays: { day: string; why: string }[]
  leaveType: { id: string; name: string; requiresApproval: boolean }
  approver: { userId: string; name: string } | null
  balanceAfter: number | null
  problems: string[]
}

export interface LeaveRequest {
  id: string
  startDate: string
  endDate: string
  startHalf: boolean
  endHalf: boolean
  days: number
  sandwichDays: number
  reason: string | null
  status: LeaveStatus
  leaveType: { id: string; name: string; code: string; color: string | null }
  employee: { id: string; userId: string | null; name: string }
  approver: string | null
  decidedBy: string | null
  decidedAt: string | null
  decisionNote: string | null
  createdAt: string
  mine: boolean
  canDecide: boolean
  canCancel: boolean
}

export interface Holiday {
  id: string
  name: string
  date: string
  isOptional: boolean
  location: { id: string; name: string } | null
}

export const ACCRUAL_LABELS: Record<LeaveAccrual, string> = {
  YEARLY_UPFRONT: 'All at the start of the year',
  MONTHLY: 'Every month',
  QUARTERLY: 'Every quarter',
  HALF_YEARLY: 'Every six months',
  MANUAL: 'Only when HR adds it',
}

export const PERIOD_LABELS: Record<LeavePeriod, string> = { MONTH: 'month', QUARTER: 'quarter', HALF_YEAR: 'half-year', YEAR: 'year' }

export const STATUS_LABELS: Record<LeaveStatus, string> = { PENDING: 'Waiting', APPROVED: 'Approved', REJECTED: 'Declined', CANCELLED: 'Cancelled' }

/** Fired when a leave you're part of changes (socket 'leave:changed'): leave pages reload. */
export const LEAVE_CHANGED_EVENT = 'skedula:leave-changed'

const n = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1))
export const daysText = (v: number) => `${n(v)} day${v === 1 ? '' : 's'}`

/** The company's rules for one type, in plain words (same order as Pimon's, ai-service leave_tools.py). */
export function ruleChips(t: LeaveTypeRules): string[] {
  const out: string[] = []
  if (t.unlimited) out.push('No fixed number of days')
  else if (t.accrual === 'MANUAL') out.push('Given by HR')
  else out.push(`${n(t.annualAllowance)} a year · ${ACCRUAL_LABELS[t.accrual].toLowerCase()}`)
  if (!t.isPaid) out.push('Unpaid')
  if (!t.allowedDuringProbation) out.push('Not during probation')
  if (t.minTenureDays) out.push(`After ${t.minTenureDays} days in the job`)
  if (t.sandwich) out.push('Weekends in between count')
  if (t.limitDays && t.limitPeriod) out.push(`Max ${n(t.limitDays)} per ${PERIOD_LABELS[t.limitPeriod]}`)
  if (t.maxConsecutiveDays) out.push(`Max ${t.maxConsecutiveDays} in a row`)
  if (t.noticeDays) out.push(`Apply ${t.noticeDays} days ahead`)
  if (t.carryForwardMax) out.push(`Carry forward up to ${n(t.carryForwardMax)}`)
  if (!t.allowHalfDay) out.push('No half days')
  if (t.allowNegative) out.push('Can go below zero')
  if (!t.requiresApproval) out.push('No approval needed')
  return out
}
