import { Bot, CalendarDays, Contact, LayoutDashboard, MessagesSquare, Users, Video, type LucideIcon } from 'lucide-react'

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
  { label: 'Teams', path: '/app/teams', icon: Users },
  { label: 'People', path: '/app/people', icon: Contact },
  {
    label: 'Calendar',
    path: '/app/calendar',
    icon: CalendarDays,
    comingSoon: true,
    promise: 'See everyone’s availability side by side, and let Pimon find a time that works for the whole team.',
  },
  {
    label: 'Meetings',
    path: '/app/meetings',
    icon: Video,
    comingSoon: true,
    promise: 'Meet in Skedula’s own video room, with the meeting’s documents at hand and Pimon there to answer questions.',
  },
]
