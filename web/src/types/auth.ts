export type OrganizationRole = 'OWNER' | 'ADMIN' | 'MANAGER' | 'MEMBER'

export interface Me {
  user: { id: string; email: string; firstName: string; lastName: string; timezone: string }
  organization: { id: string; name: string; slug: string; timezone: string }
  role: OrganizationRole
  organizations: { id: string; name: string; role: OrganizationRole }[]
}

export const MANAGER_ROLES: OrganizationRole[] = ['OWNER', 'ADMIN', 'MANAGER']
