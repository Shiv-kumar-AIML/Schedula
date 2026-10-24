export type TeamRole = 'LEAD' | 'MEMBER'

export interface TeamMember {
  userId: string
  name: string
  email: string
  timezone: string | null
  role: TeamRole
}

export interface TeamSummary {
  id: string
  name: string
  description: string | null
  memberCount: number
  leads: TeamMember[]
}
