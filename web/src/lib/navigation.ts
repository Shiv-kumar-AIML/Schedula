import { Bot, CalendarDays, CheckSquare, FolderKanban, LayoutDashboard, Library, Users, Video, type LucideIcon } from 'lucide-react'

export interface NavItem {
  label: string
  path: string
  icon: LucideIcon
  // Not built yet — the route renders <ComingSoon>. Flip when the module ships.
  comingSoon?: boolean
}

// One list drives both the sidebar and the router (App.tsx), so they can't drift apart.
export const NAV_ITEMS: NavItem[] = [
  { label: 'Home', path: '/app', icon: LayoutDashboard },
  { label: 'Pimon', path: '/app/pimon', icon: Bot },
  { label: 'Calendar', path: '/app/calendar', icon: CalendarDays, comingSoon: true },
  { label: 'Meetings', path: '/app/meetings', icon: Video, comingSoon: true },
  { label: 'Projects', path: '/app/projects', icon: FolderKanban, comingSoon: true },
  { label: 'Tasks', path: '/app/tasks', icon: CheckSquare, comingSoon: true },
  { label: 'Teams', path: '/app/teams', icon: Users },
  { label: 'Knowledge', path: '/app/knowledge', icon: Library, comingSoon: true },
]
