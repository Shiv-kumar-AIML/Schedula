import type { ReactNode } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { usePageTitle } from '@/hooks/usePageTitle'
import { cn } from '@/lib/utils'
import { sectionsFor, type SettingsKey, type SettingsSection } from '@/lib/settingsSections'
import PageHeader from '@/components/shared/PageHeader'
import ProfileSection from '@/components/settings/ProfileSection'
import HoursSection from '@/components/settings/HoursSection'
import NotificationsSection from '@/components/settings/NotificationsSection'
import AppearanceSection from '@/components/settings/AppearanceSection'
import SecuritySection from '@/components/settings/SecuritySection'
import DangerSection from '@/components/settings/DangerSection'
import { CompanyGeneralSection, JoiningSection, StructureSection } from '@/components/settings/CompanySections'
import Members from '@/pages/Members'
import SectionTitle from '@/components/settings/SectionTitle'
import LeaveSection from '@/components/settings/LeaveSection'

const CONTENT: Record<Exclude<SettingsKey, 'billing'>, () => ReactNode> = {
  profile: () => <ProfileSection />,
  'working-hours': () => <HoursSection />,
  notifications: () => <NotificationsSection />,
  appearance: () => <AppearanceSection />,
  security: () => <SecuritySection />,
  company: () => <CompanyGeneralSection />,
  structure: () => <StructureSection />,
  leave: () => <LeaveSection />,
  joining: () => <JoiningSection />,
  roles: () => (
    <>
      <SectionTitle title="People & roles">Who can do what. Owners and admins manage access; HR runs people; managers run teams and tasks; members do their own work.</SectionTitle>
      <Members embedded />
    </>
  ),
  danger: () => <DangerSection />,
}

// `desktopOnly`: /app/settings on a wide screen shows Profile, so it is marked there — but on a
// phone that URL is the plain list, with nothing selected.
function NavItem({ section, active, desktopOnly = false }: { section: SettingsSection; active: boolean; desktopOnly?: boolean }) {
  const Icon = section.icon
  const body = (
    <>
      <Icon className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{section.label}</span>
      {section.soon ? (
        <span className="rounded-md bg-rose/15 px-1.5 py-0.5 text-[10px] font-semibold text-rose-text">Soon</span>
      ) : (
        <ChevronRight className="size-4 shrink-0 text-muted-foreground md:hidden" />
      )}
    </>
  )
  const base = 'flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm md:py-2'
  if (section.soon) return <span className={cn(base, 'cursor-default text-muted-foreground opacity-60')}>{body}</span>
  return (
    <Link
      to={`/app/settings/${section.key}`}
      aria-current={active && !desktopOnly ? 'page' : undefined}
      className={cn(
        base,
        'outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50',
        active && !desktopOnly
          ? 'bg-brand-soft font-semibold text-brand-text hover:bg-brand-soft'
          : cn(section.danger ? 'text-destructive' : 'text-foreground md:text-muted-foreground', active && 'md:bg-brand-soft md:font-semibold md:text-brand-text'),
        'max-md:bg-card max-md:border max-md:border-edge',
      )}
    >
      {body}
    </Link>
  )
}

/**
 * Settings (docs/17_SETTINGS.md): "You" for everyone, "Company" by role. On a phone,
 * /app/settings is the list and each section opens on its own with a back link.
 */
export default function Settings() {
  const { me } = useAuth()
  const { section } = useParams<{ section?: string }>()
  const sections = sectionsFor(me?.role)
  const current = section ? sections.find((s) => s.key === section && !s.soon) : undefined
  usePageTitle(current ? `${current.label} · Settings` : 'Settings')

  // An unknown section, or one this role doesn't have (D38): back to the list.
  if (section && !current) return <Navigate to="/app/settings" replace />
  const shown = (current?.key ?? 'profile') as Exclude<SettingsKey, 'billing'>
  const you = sections.filter((s) => s.group === 'you')
  const company = sections.filter((s) => s.group === 'company')

  return (
    <div className="mx-auto max-w-6xl">
      <div className={cn(current && 'max-md:hidden')}>
        <PageHeader title="Settings" subtitle={company.length ? `You, and ${me?.organization?.name ?? 'your company'}.` : 'Your profile, hours and notifications.'} />
      </div>
      <div className="grid gap-6 md:grid-cols-[15rem_minmax(0,1fr)]">
        <nav aria-label="Settings" className={cn('h-fit space-y-1 md:sticky md:top-4', current && 'max-md:hidden')}>
          <p className="px-3 pb-1 text-[11px] font-bold tracking-wide text-muted-foreground uppercase">You</p>
          <div className="space-y-1 max-md:space-y-2">
            {you.map((s) => (
              <NavItem key={s.key} section={s} active={s.key === shown} desktopOnly={!current} />
            ))}
          </div>
          {company.length > 0 && (
            <>
              <p className="truncate px-3 pt-4 pb-1 text-[11px] font-bold tracking-wide text-muted-foreground uppercase">Company · {me?.organization?.name}</p>
              <div className="space-y-1 max-md:space-y-2">
                {company.map((s) => (
                  <NavItem key={s.key} section={s} active={s.key === shown} desktopOnly={!current} />
                ))}
              </div>
            </>
          )}
        </nav>
        <section aria-label={current?.label ?? 'Profile'} className={cn('min-w-0', !current && 'max-md:hidden')}>
          {current && (
            <Link to="/app/settings" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground md:hidden">
              <ChevronLeft className="size-4" /> Settings
            </Link>
          )}
          {CONTENT[shown]()}
        </section>
      </div>
    </div>
  )
}
