import { useState } from 'react'
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom'
import { Check, ChevronsUpDown, LogOut, Menu, Settings, X } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { NAV_ITEMS } from '@/lib/navigation'
import { cn, fullName, initials } from '@/lib/utils'
import { ROLE_LABELS } from '@/types/auth'
import { Button } from '@/components/ui/button'
import Wordmark from '@/components/shared/Wordmark'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

function NavItemLink({ item, onNavigate }: { item: (typeof NAV_ITEMS)[number]; onNavigate?: () => void }) {
  return (
    <NavLink
      to={item.path}
      end={item.path === '/app'}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          'relative flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors hover:bg-muted hover:text-foreground',
          item.comingSoon ? 'text-sidebar-foreground/60' : 'text-sidebar-foreground',
          isActive &&
            'bg-sidebar-accent text-sidebar-accent-foreground before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-violet hover:bg-sidebar-accent',
        )
      }
    >
      <item.icon className="size-4" />
      <span className="flex-1">{item.label}</span>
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
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent font-heading text-sm font-semibold text-accent-foreground">
        {initials(me.organization.name)}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium text-foreground">{me.organization.name}</span>
        <span className="block text-xs text-muted-foreground">{me.role ? ROLE_LABELS[me.role] : ''}</span>
      </span>
    </span>
  )
  if (me.organizations.length < 2) return <div className="flex items-center rounded-lg border border-sidebar-border p-2">{label}</div>

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<button className="flex w-full items-center gap-1 rounded-lg border border-sidebar-border p-2 hover:bg-muted" />}>
        {label}
        <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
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
            {org.id === me.organization?.id && <Check className="size-4 text-violet" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function UserBlock({ onLogout, onNavigate }: { onLogout: () => void; onNavigate?: () => void }) {
  const { me } = useAuth()
  const name = fullName(me?.user.firstName, me?.user.lastName)
  return (
    <div className="flex items-center gap-1 border-t border-sidebar-border pt-3">
      <DropdownMenu>
        <DropdownMenuTrigger render={<button className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md p-1.5 text-left hover:bg-muted" />}>
          <Avatar className="size-8">
            {me?.user.avatarUrl && <AvatarImage src={me.user.avatarUrl} alt="" referrerPolicy="no-referrer" />}
            <AvatarFallback className="text-xs">{initials(name)}</AvatarFallback>
          </Avatar>
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium text-foreground">{name}</span>
            <span className="block truncate text-xs text-muted-foreground">{me?.user.email}</span>
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="top" className="w-56">
          <DropdownMenuItem render={<Link to="/app/settings" onClick={onNavigate} />}>
            <Settings /> Settings
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={onLogout}>
            <LogOut /> Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button variant="ghost" size="icon" onClick={onLogout} aria-label="Sign out" title="Sign out">
        <LogOut />
      </Button>
    </div>
  )
}

function Sidebar({ onNavigate, onLogout }: { onNavigate?: () => void; onLogout: () => void }) {
  const main = NAV_ITEMS.filter((i) => !i.comingSoon)
  const next = NAV_ITEMS.filter((i) => i.comingSoon)
  return (
    <nav className="flex h-full flex-col gap-1 p-3" aria-label="Main">
      <div className="mb-4 px-2 py-1.5">
        <Wordmark small to="/app" />
      </div>
      <div className="mb-4">
        <WorkspaceBlock />
      </div>
      {main.map((item) => (
        <NavItemLink key={item.path} item={item} onNavigate={onNavigate} />
      ))}
      {next.length > 0 && (
        <>
          <p className="mt-5 mb-1 px-3 text-xs text-muted-foreground/80">Coming next</p>
          {next.map((item) => (
            <NavItemLink key={item.path} item={item} onNavigate={onNavigate} />
          ))}
        </>
      )}
      <div className="mt-auto">
        <UserBlock onLogout={onLogout} onNavigate={onNavigate} />
      </div>
    </nav>
  )
}

export default function DashboardLayout() {
  const { me, logout } = useAuth()
  const navigate = useNavigate()
  const [mobileOpen, setMobileOpen] = useState(false)
  const name = fullName(me?.user.firstName, me?.user.lastName)

  const handleLogout = async () => {
    await logout()
    navigate('/sign-in', { replace: true })
  }

  return (
    <div className="flex min-h-dvh">
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 border-r border-sidebar-border bg-sidebar md:block">
        <Sidebar onLogout={handleLogout} />
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-ink/70 backdrop-blur-sm" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 border-r border-sidebar-border bg-sidebar">
            <Button variant="ghost" size="icon" className="absolute top-3 right-3" onClick={() => setMobileOpen(false)} aria-label="Close menu">
              <X />
            </Button>
            <Sidebar onNavigate={() => setMobileOpen(false)} onLogout={handleLogout} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Phone only: the sidebar is behind this bar's menu button. */}
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-border/60 bg-background/85 px-3 backdrop-blur-xl md:hidden">
          <Button variant="ghost" size="icon" onClick={() => setMobileOpen(true)} aria-label="Open menu">
            <Menu />
          </Button>
          <span className="truncate text-sm font-medium">{me?.organization?.name}</span>
          <Avatar className="ml-auto size-8">
            {me?.user.avatarUrl && <AvatarImage src={me.user.avatarUrl} alt="" referrerPolicy="no-referrer" />}
            <AvatarFallback className="text-xs">{initials(name)}</AvatarFallback>
          </Avatar>
        </header>

        <main className="flex-1 px-4 py-6 md:px-10 md:py-10">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
