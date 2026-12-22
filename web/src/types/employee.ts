import type { OrganizationRole } from './auth'

export type EmploymentType = 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'INTERN' | 'CONSULTANT'
export type EmployeeStatus = 'INVITED' | 'ACTIVE' | 'NOTICE' | 'EXITED'

export const EMPLOYMENT_LABELS: Record<EmploymentType, string> = {
  FULL_TIME: 'Full-time',
  PART_TIME: 'Part-time',
  CONTRACT: 'Contract',
  INTERN: 'Intern',
  CONSULTANT: 'Consultant',
}

/** The company's record of a person: job facts only (GET /employees). */
export interface Employee {
  id: string
  userId: string | null
  employeeCode: string | null
  name: string
  firstName: string
  lastName: string
  workEmail: string
  designation: string | null
  employmentType: EmploymentType
  status: EmployeeStatus
  joiningDate: string | null
  // false = only the day they arrived in Skedula; the person (once) or HR confirms the real day.
  joiningDateConfirmed: boolean
  probationEndsOn: string | null
  department: { id: string; name: string } | null
  location: { id: string; name: string; timezone: string } | null
  manager: { id: string; name: string; userId: string | null } | null
  role: OrganizationRole | null
  avatarUrl: string | null
  // Joined through a company join link and entered their own job details; HR hasn't confirmed.
  needsReview: boolean
  joinedViaLink: string | null
  // People admins only, for someone who hasn't joined yet.
  invite?: { id: string; expiresAt: string; state: 'pending' | 'expired' | 'cancelled' } | null
}

/** What the employee maintains themselves; only they and people admins can read it. */
export interface EmployeePersonal {
  phone: string | null
  personalEmail: string | null
  dateOfBirth: string | null
  pronouns: string | null
  bio: string | null
  skills: string[]
  currentAddress: string | null
  emergencyContactName: string | null
  emergencyContactPhone: string | null
  emergencyContactRelation: string | null
}

export type ChecklistKey = 'teams' | 'profile' | 'workingHours' | 'meetManager' | 'sayHi'

export interface MyEmployee {
  employee: Employee
  personal: EmployeePersonal | null
  checklist: { key: ChecklistKey; done: boolean }[]
  // Joined through a company join link and not reviewed yet: they fill in their own job details.
  canEditJob: boolean
}

/** A company join link HR posts in a group (D37). The URL is only shown when it's made. */
export interface JoinLink {
  id: string
  label: string | null
  role: 'MEMBER' | 'MANAGER'
  expiresAt: string
  maxUses: number | null
  useCount: number
  createdAt: string
  createdBy: string | null
  joined: number
  waitingForReview: number
}

export interface Department {
  id: string
  name: string
  code: string | null
  parentId: string | null
  head: { id: string; name: string } | null
  employeeCount: number
}

export interface WorkLocation {
  id: string
  name: string
  timezone: string
  countryCode: string | null
  city: string | null
}

export interface CompanySetup {
  organization: { name: string; emailDomain: string | null; timezone: string; leaveYearStartMonth: number; weekendDays: number[] }
  departments: Department[]
  locations: WorkLocation[]
  hasHrPerson: boolean
  steps: { basics: boolean; locations: boolean; departments: boolean; leaveAndHr: boolean }
}

export interface AppNotification {
  id: string
  kind: string
  title: string
  body: string | null
  entityType: string | null
  entityId: string | null
  readAt: string | null
  createdAt: string
}

/** One row of Settings → Notifications (GET /notifications/preferences). */
export interface NotificationPreference {
  kind: string
  label: string
  hint: string | null
  bell: boolean
  popup: boolean
  // Always in the bell (it asks you to act), or never in it (chat and calendar have their own).
  bellLocked: boolean
  popupOnly: boolean
}
