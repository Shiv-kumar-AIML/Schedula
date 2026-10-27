export type OrganizationRole = 'OWNER' | 'ADMIN' | 'MANAGER' | 'MEMBER'
export type AuthProviderName = 'GOOGLE' | 'MICROSOFT'

export interface Me {
  user: { id: string; email: string; firstName: string; lastName: string; timezone: string; avatarUrl: string | null }
  // null while onboarding: signed in, but not in a workspace yet.
  organization: { id: string; name: string; slug: string; timezone: string } | null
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

export const ROLE_LABELS: Record<OrganizationRole, string> = {
  OWNER: 'Owner',
  ADMIN: 'Admin',
  MANAGER: 'Manager',
  MEMBER: 'Member',
}
