import { useState } from 'react'
import { NavLink, Outlet, useMatch, useNavigate } from 'react-router-dom'
import { Check, ChevronsUpDown, LogOut, Menu, Monitor, Moon, Settings, Sun, UserRound, X } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { NAV_ITEMS } from '@/lib/navigation'
import { avatarColor, cn, fullName, initials } from '@/lib/utils'
import { ROLE_LABELS } from '@/types/auth'
import { Button } from '@/components/ui/button'
import Wordmark from '@/components/shared/Wordmark'
import ChatRealtime from '@/components/chat/ChatRealtime'
import ThemeToggle from '@/components/shared/ThemeToggle'
import NotificationBell from '@/components/shared/NotificationBell'
import { setThemeChoice, useThemeChoice, type ThemeChoice } from '@/lib/theme'
import { totalUnread, useChatStore } from '@/store/useChatStore'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

function UnreadBadge() {
  const unread = useChatStore((s) => totalUnread(s.conversations))
  if (!unread) return null
  return (
    <span className="flex h-[18px] min-w-5 items-center justify-center rounded-md bg-brand-soft px-1.5 text-[11px] font-bold text-brand-text tabular-nums" aria-label={`${unread} unread`}>
      {unread > 99 ? '99+' : unread}
    </span>
  )
}

function NavItemLink({ item, onNavigate }: { item: (typeof NAV_ITEMS)[number]; onNavigate?: () => void }) {
  return (
    <NavLink
      to={item.path}
      end={item.path === '/app'}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          'flex items-center gap-3 rounded-lg border border-transparent px-2.5 py-2 text-[13.5px] font-medium transition-colors hover:bg-muted hover:text-foreground [&>svg]:opacity-85',
          item.comingSoon ? 'text-sidebar-foreground/60' : 'text-sidebar-foreground',
          // Active: a brand wash fading right, a hairline, and a brand-coloured icon (design 04).
          isActive && 'border-edge bg-[linear-gradient(90deg,var(--brand-soft),transparent)] font-semibold text-foreground shadow-[var(--shadow-1)] hover:bg-[linear-gradient(90deg,var(--brand-soft),transparent)] [&>svg]:text-brand [&>svg]:opacity-100',
        )
      }
    >
      <item.icon className="size-4" />
      <span className="flex-1">{item.label}</span>
      {item.path === '/app/chat' && <UnreadBadge />}
      {item.comingSoon && <span className="rounded-full border border-edge px-1.5 text-[10px] leading-4 font-bold tracking-wide text-muted-foreground uppercase">Soon</span>}
    </NavLink>
  )
}

// The workspace you're in, and (when you belong to several) the switcher.
function WorkspaceBlock() {
  const { me, switchWorkspace } = useAuth()
  const navigate = useNavigate()
  if (!me?.organization) return null
  const label = (
    <span className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
      <span className="bg-brand-gradient flex size-7 shrink-0 items-center justify-center rounded-[7px] font-heading text-[11.5px] font-bold text-white">
        {initials(me.organization.name)}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium text-foreground">{me.organization.name}</span>
        <span className="block text-xs text-muted-foreground">{me.role ? ROLE_LABELS[me.role] : ''}</span>
      </span>
    </span>
  )
  if (me.organizations.length < 2) return <div className="panel flex items-center rounded-[10px] p-2">{label}</div>

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<button className="panel flex w-full items-center gap-1 rounded-[10px] p-2 hover:bg-muted" />}>
        {label}
        <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Switch workspace</DropdownMenuLabel>
        {me.organizations.map((org) => (
          <DropdownMenuItem
            key={org.id}
            onClick={async () => {
              if (org.id === me.organization?.id) return
              await switchWorkspace(org.id)
              navigate('/app', { replace: true })
            }}
          >
            <span className="flex-1 truncate">{org.name}</span>
            {org.id === me.organization?.id && <Check className="size-4 text-brand" />}
          </DropdownMenuItem>
        ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const THEME_OPTIONS: { value: ThemeChoice; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'Match my device', icon: Monitor },
]

function UserBlock({ onLogout }: { onLogout: () => void }) {
  const { me } = useAuth()
  const theme = useThemeChoice()
  const navigate = useNavigate()
  const name = fullName(me?.user.firstName, me?.user.lastName)
  return (
    <div className="flex items-center gap-1 border-t border-sidebar-border pt-3">
      <DropdownMenu>
        <DropdownMenuTrigger render={<button className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md p-1.5 text-left hover:bg-muted" />}>
          <Avatar className="size-8">
            {me?.user.avatarUrl && <AvatarImage src={me.user.avatarUrl} alt="" referrerPolicy="no-referrer" />}
            <AvatarFallback className="text-xs font-bold text-primary-foreground" style={{ background: avatarColor(name) }}>
              {initials(name)}
            </AvatarFallback>
          </Avatar>
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium text-foreground">{name}</span>
            <span className="block truncate text-xs text-muted-foreground">{me?.user.email}</span>
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="top" className="w-56">
          <DropdownMenuItem onClick={() => navigate('/app/settings/profile')}>
            <UserRound /> Your profile
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => navigate('/app/settings')}>
            <Settings /> Settings
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>Appearance</DropdownMenuLabel>
            {THEME_OPTIONS.map((option) => (
              <DropdownMenuItem key={option.value} onClick={() => setThemeChoice(option.value)}>
                <option.icon /> <span className="flex-1">{option.label}</span>
                {theme === option.value && <Check className="text-brand" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={onLogout}>
            <LogOut /> Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ThemeToggle />
    </div>
  )
}

function Sidebar({ onNavigate, onLogout }: { onNavigate?: () => void; onLogout: () => void }) {
  return (
    <nav className="flex h-full flex-col gap-1 p-3" aria-label="Main">
      <div className="mb-4 flex items-center justify-between py-1.5 pl-2">
        <Wordmark small to="/app" />
        <NotificationBell />
      </div>
      <div className="mb-4">
        <WorkspaceBlock />
      </div>
      {/* One list, in the order people use it (design 04); unbuilt modules carry a "Soon" tag. */}
      {NAV_ITEMS.map((item) => (
        <NavItemLink key={item.path} item={item} onNavigate={onNavigate} />
      ))}
      <div className="mt-auto">
        <UserBlock onLogout={onLogout} />
      </div>
    </nav>
  )
}

export default function DashboardLayout() {
  const { me, logout } = useAuth()
  const navigate = useNavigate()
  const [mobileOpen, setMobileOpen] = useState(false)
  const name = fullName(me?.user.firstName, me?.user.lastName)
  // Chat and Pimon fill the screen edge to edge (its own panes scroll); every other page is padded.
  const chatRoute = useMatch('/app/chat/*')
  const pimonRoute = useMatch('/app/pimon')
  const fullBleed = !!(chatRoute || pimonRoute)
  const mobileUnread = useChatStore((s) => totalUnread(s.conversations))

  const handleLogout = async () => {
    await logout()
    navigate('/sign-in', { replace: true })
  }

  return (
    <div className="flex min-h-dvh">
      <ChatRealtime />
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 border-r border-sidebar-border bg-sidebar backdrop-blur-2xl backdrop-saturate-150 md:block">
        <Sidebar onLogout={handleLogout} />
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-scrim/70" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 border-r border-sidebar-border bg-popover backdrop-blur-2xl">
            <Button variant="ghost" size="icon" className="absolute top-3 right-3" onClick={() => setMobileOpen(false)} aria-label="Close menu">
              <X />
            </Button>
            <Sidebar onNavigate={() => setMobileOpen(false)} onLogout={handleLogout} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Phone only: the sidebar is behind this bar's menu button. */}
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-sidebar-border bg-popover/80 px-3 backdrop-blur-2xl md:hidden">
          <Button variant="ghost" size="icon" className="relative" onClick={() => setMobileOpen(true)} aria-label={mobileUnread ? `Open menu, ${mobileUnread} unread messages` : 'Open menu'}>
            <Menu />
            {mobileUnread > 0 && <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-brand ring-2 ring-sidebar" />}
          </Button>
          <span className="truncate text-sm font-bold">{me?.organization?.name}</span>
          <NotificationBell className="ml-auto" />
          <ThemeToggle />
          <Avatar className="size-8">
            {me?.user.avatarUrl && <AvatarImage src={me.user.avatarUrl} alt="" referrerPolicy="no-referrer" />}
            <AvatarFallback className="text-xs font-bold text-primary-foreground" style={{ background: avatarColor(name) }}>
              {initials(name)}
            </AvatarFallback>
          </Avatar>
        </header>

        <main className={fullBleed ? 'h-[calc(100dvh-3.5rem)] min-h-0 flex-none overflow-hidden md:h-dvh' : 'flex-1 px-4 py-6 md:px-10 md:py-10'}>
          {/* Keyed by workspace: switching workspaces remounts the page, so nothing shows the old one's data. */}
          <Outlet key={me?.organization?.id ?? 'none'} />
        </main>
      </div>
    </div>
  )
}
