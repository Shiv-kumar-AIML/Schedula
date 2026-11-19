export type TeamRole = 'LEAD' | 'MEMBER'

// A person as the API returns them in member lists and teams.
export interface Person {
  userId: string
  name: string
  email: string
  timezone: string | null
  avatarUrl: string | null
  calendarConnected: boolean
  // Workspace role in /members, team role inside a team.
  role: string
}

export interface TeamSummary {
  id: string
  name: string
  description: string | null
  memberCount: number
  leads: Person[]
  // A few members' faces for the card (leads first).
  preview?: Person[]
  myRole: TeamRole | null
}

export interface TeamDetail {
  id: string
  name: string
  description: string | null
  members: Person[]
}
