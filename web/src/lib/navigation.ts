import { Bot, CalendarDays, CheckSquare, Contact, FileText, LayoutDashboard, MessagesSquare, Settings, Users, Video, type LucideIcon } from 'lucide-react'

export interface NavItem {
  label: string
  path: string
  icon: LucideIcon
  // Not built yet: the route renders <ComingSoon>. Flip when the module ships.
  comingSoon?: boolean
  // One line on the ComingSoon page: what this module will do.
  promise?: string
}

// One list drives both the sidebar and the router (App.tsx), so they can't drift apart.
// Only modules in the current scope (docs/01_PRODUCT_SCOPE.md) appear here.
export const NAV_ITEMS: NavItem[] = [
  { label: 'Home', path: '/app', icon: LayoutDashboard },
  { label: 'Pimon', path: '/app/pimon', icon: Bot },
  { label: 'Chat', path: '/app/chat', icon: MessagesSquare },
  { label: 'Tasks', path: '/app/tasks', icon: CheckSquare },
  { label: 'Teams', path: '/app/teams', icon: Users },
  { label: 'People', path: '/app/people', icon: Contact },
  { label: 'Calendar', path: '/app/calendar', icon: CalendarDays },
  {
    label: 'Meetings',
    path: '/app/meetings',
    icon: Video,
    comingSoon: true,
    promise: 'Meet in Skedula’s own video room, with the meeting’s documents at hand and Pimon there to answer questions.',
  },
  {
    label: 'Documents',
    path: '/app/documents',
    icon: FileText,
    comingSoon: true,
    promise: 'Share specs and notes with a meeting or a team. Pimon reads them and answers from them, with the source, only for people allowed to see them.',
  },
  {
    label: 'Settings',
    path: '/app/settings',
    icon: Settings,
    comingSoon: true,
    promise: 'Your profile, working hours and connected calendars, and for admins the workspace, its domain and billing.',
  },
]
