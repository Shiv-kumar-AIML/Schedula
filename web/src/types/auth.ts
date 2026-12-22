export type OrganizationRole = 'OWNER' | 'ADMIN' | 'HR' | 'MANAGER' | 'MEMBER'
export type AuthProviderName = 'GOOGLE' | 'MICROSOFT'

export interface Me {
  user: { id: string; email: string; firstName: string; lastName: string; timezone: string; avatarUrl: string | null }
  // null while onboarding: signed in, but not in a workspace yet.
  // emailDomain: only accounts on this company domain can join (null = legacy, unlocked).
  organization: { id: string; name: string; slug: string; timezone: string; emailDomain: string | null } | null
  role: OrganizationRole | null
  organizations: { id: string; name: string; role: OrganizationRole }[]
  connectedAccounts: { provider: AuthProviderName; email: string; status: string; calendarConnected: boolean }[]
  pendingInvitations: { id: string; role: OrganizationRole; expiresAt: string; organization: { id: string; name: string } }[]
}

export interface AuthConfig {
  providers: { google: boolean; microsoft: boolean }
  passwordLogin: boolean
}

export const MANAGER_ROLES: OrganizationRole[] = ['OWNER', 'ADMIN', 'MANAGER']
export const ADMIN_ROLES: OrganizationRole[] = ['OWNER', 'ADMIN']
// Owner, admin and HR run people operations: add employees, joining links, company structure.
export const PEOPLE_ADMIN_ROLES: OrganizationRole[] = ['OWNER', 'ADMIN', 'HR']

export const ROLE_LABELS: Record<OrganizationRole, string> = {
  OWNER: 'Owner',
  ADMIN: 'Admin',
  HR: 'HR',
  MANAGER: 'Manager',
  MEMBER: 'Member',
}
