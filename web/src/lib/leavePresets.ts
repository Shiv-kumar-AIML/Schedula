import type { LeaveTypeRules } from '@/types/leave'

// Starting points for Settings → Leave policy (docs/18_LEAVE.md).
export const BASE: LeaveTypeRules = {
  name: '',
  code: '',
  description: null,
  color: '#6366f1',
  isPaid: true,
  unlimited: false,
  annualAllowance: 12,
  accrual: 'YEARLY_UPFRONT',
  prorate: true,
  carryForwardMax: 0,
  allowedDuringProbation: true,
  minTenureDays: 0,
  employmentTypes: [],
  noticeDays: 0,
  allowHalfDay: true,
  maxConsecutiveDays: null,
  limitDays: null,
  limitPeriod: null,
  allowNegative: false,
  sandwich: false,
  requiresApproval: true,
}

/** Common starting points. HR changes anything; nothing here is a rule the code assumes. */
export const PRESETS: { label: string; rules: LeaveTypeRules }[] = [
  { label: 'Casual leave', rules: { ...BASE, name: 'Casual leave', code: 'CL', color: '#6366f1', annualAllowance: 12, accrual: 'MONTHLY', allowedDuringProbation: false, sandwich: true, limitDays: 2, limitPeriod: 'MONTH' } },
  { label: 'Sick leave', rules: { ...BASE, name: 'Sick leave', code: 'SL', color: '#06b6d4', annualAllowance: 6, accrual: 'YEARLY_UPFRONT', requiresApproval: true } },
  { label: 'Earned leave', rules: { ...BASE, name: 'Earned leave', code: 'EL', color: '#8b5cf6', annualAllowance: 15, accrual: 'QUARTERLY', allowedDuringProbation: false, carryForwardMax: 10, noticeDays: 7, sandwich: true } },
  { label: 'Loss of pay', rules: { ...BASE, name: 'Loss of pay', code: 'LOP', color: '#64748b', isPaid: false, unlimited: true, annualAllowance: 0, accrual: 'MANUAL' } },
  { label: 'Comp off', rules: { ...BASE, name: 'Comp off', code: 'CO', color: '#10b981', annualAllowance: 0, accrual: 'MANUAL' } },
  { label: 'Blank', rules: BASE },
]
