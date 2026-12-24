import { Bot, CalendarDays, CheckSquare, Contact, FileText, LayoutDashboard, MessagesSquare, Plane, Settings, Users, Video, type LucideIcon } from 'lucide-react'

// Everyday work first, then the company around it, then Settings at the foot of the sidebar.
export type NavGroup = 'work' | 'company' | 'settings'

export interface NavItem {
  label: string
  group: NavGroup
  path: string
  icon: LucideIcon
  // In the bar at the bottom of a phone: the five things people open all day.
  onPhoneBar?: boolean
  // Not built yet: the route renders <ComingSoon>. Flip when the module ships.
  comingSoon?: boolean
  // One line on the ComingSoon page: what this module will do.
  promise?: string
}

// One list drives both the sidebar and the router (App.tsx), so they can't drift apart.
// Only modules in the current scope (docs/01_PRODUCT_SCOPE.md) appear here.
export const NAV_ITEMS: NavItem[] = [
  { label: 'Home', group: 'work', path: '/app', icon: LayoutDashboard, onPhoneBar: true },
  { label: 'Pimon', group: 'work', path: '/app/pimon', icon: Bot, onPhoneBar: true },
  { label: 'Chat', group: 'work', path: '/app/chat', icon: MessagesSquare, onPhoneBar: true },
  { label: 'Meetings', group: 'work', path: '/app/meetings', icon: Video, onPhoneBar: true },
  { label: 'Calendar', group: 'work', path: '/app/calendar', icon: CalendarDays },
  { label: 'Tasks', group: 'work', path: '/app/tasks', icon: CheckSquare, onPhoneBar: true },
  { label: 'People', group: 'company', path: '/app/people', icon: Contact },
  { label: 'Teams', group: 'company', path: '/app/teams', icon: Users },
  { label: 'Leave', group: 'company', path: '/app/leave', icon: Plane },
  {
    label: 'Documents',
    group: 'company',
    path: '/app/documents',
    icon: FileText,
    comingSoon: true,
    promise: 'Share specs and notes with your whole team in one place. Until then, attach a document to a meeting: Pimon already reads it and answers from it there.',
  },
  { label: 'Settings', group: 'settings', path: '/app/settings', icon: Settings },
]
