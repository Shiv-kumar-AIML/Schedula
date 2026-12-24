import { Bell, Plane, Building2, KeyRound, Network, Palette, Clock, ShieldAlert, UserRound, UserPlus, Users, CreditCard, type LucideIcon } from 'lucide-react'
import { ADMIN_ROLES, PEOPLE_ADMIN_ROLES, type OrganizationRole } from '@/types/auth'

// Settings → its sections (docs/17_SETTINGS.md). "You" is everyone's; "Company" sections show
// only for the roles that run them (D38) — the API refuses the rest anyway.
export type SettingsKey = 'profile' | 'working-hours' | 'notifications' | 'appearance' | 'security' | 'company' | 'structure' | 'joining' | 'leave' | 'roles' | 'danger' | 'billing'

export interface SettingsSection {
  key: SettingsKey
  label: string
  group: 'you' | 'company'
  icon: LucideIcon
  roles?: OrganizationRole[]
  soon?: boolean
  danger?: boolean
}

export const SETTINGS_SECTIONS: SettingsSection[] = [
  { key: 'profile', label: 'Profile', group: 'you', icon: UserRound },
  { key: 'working-hours', label: 'Working hours & calendar', group: 'you', icon: Clock },
  { key: 'notifications', label: 'Notifications', group: 'you', icon: Bell },
  { key: 'appearance', label: 'Appearance', group: 'you', icon: Palette },
  { key: 'security', label: 'Sign-in & security', group: 'you', icon: KeyRound },
  { key: 'company', label: 'Company details', group: 'company', icon: Building2, roles: PEOPLE_ADMIN_ROLES },
  { key: 'structure', label: 'Departments & offices', group: 'company', icon: Network, roles: PEOPLE_ADMIN_ROLES },
  { key: 'leave', label: 'Leave policy', group: 'company', icon: Plane, roles: PEOPLE_ADMIN_ROLES },
  { key: 'joining', label: 'How people join', group: 'company', icon: UserPlus, roles: PEOPLE_ADMIN_ROLES },
  { key: 'roles', label: 'Roles & access', group: 'company', icon: Users, roles: ADMIN_ROLES },
  { key: 'danger', label: 'Ownership & closing', group: 'company', icon: ShieldAlert, roles: ['OWNER'], danger: true },
  { key: 'billing', label: 'Plan & billing', group: 'company', icon: CreditCard, roles: ADMIN_ROLES, soon: true },
]

export const sectionsFor = (role: OrganizationRole | null | undefined) => SETTINGS_SECTIONS.filter((s) => !s.roles || (role && s.roles.includes(role)))
