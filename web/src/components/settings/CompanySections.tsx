import { useCallback, useEffect, useState } from 'react'
import { Link2, Lock } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { apiErrorMessage } from '@/lib/utils'
import { useAuth } from '@/contexts/AuthContext'
import { ADMIN_ROLES } from '@/types/auth'
import type { CompanySetup as Setup } from '@/types/employee'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Basics, Departments, LeaveAndHr, Offices } from '@/components/company/CompanyForms'
import JoinLinkDialog from '@/components/people/JoinLinkDialog'
import SectionTitle from './SectionTitle'

/** GET /company/setup, reloadable after a save. */
function useCompanySetup() {
  const [setup, setSetup] = useState<Setup | null>(null)
  const reload = useCallback(() => {
    api.get<Setup>('/company/setup').then(
      (r) => setSetup(r.data),
      (err) => toast.error(apiErrorMessage(err, 'Could not load the company settings.')),
    )
  }, [])
  useEffect(() => {
    let live = true
    api.get<Setup>('/company/setup').then(
      (r) => live && setSetup(r.data),
      (err) => live && toast.error(apiErrorMessage(err, 'Could not load the company settings.')),
    )
    return () => {
      live = false
    }
  }, [])
  return { setup, reload }
}

/** Name, domain (locked), timezone, leave year and weekend. */
export function CompanyGeneralSection() {
  const { refreshMe } = useAuth()
  const { setup, reload } = useCompanySetup()
  const saved = () => {
    reload()
    void refreshMe()
  }
  return (
    <div>
      <SectionTitle title="General">Everyone in the company sees its name.</SectionTitle>
      {!setup ? (
        <Skeleton className="h-96" />
      ) : (
        <div className="space-y-4">
          <section className="bento p-5" aria-label="Company">
            <Basics key={setup.organization.name + setup.organization.timezone} setup={setup} onSaved={saved} />
          </section>
          <section className="bento p-5" aria-label="Leave year and weekend">
            <h3 className="mb-4 font-semibold">Leave year & weekend</h3>
            <LeaveAndHr key={setup.organization.leaveYearStartMonth + setup.organization.weekendDays.join()} setup={setup} onSaved={reload} />
          </section>
        </div>
      )}
    </div>
  )
}

/** The org chart's departments and the company's offices. */
export function StructureSection() {
  const { setup, reload } = useCompanySetup()
  return (
    <div>
      <SectionTitle title="Departments & offices">The structure on your org chart, and where people work.</SectionTitle>
      {!setup ? (
        <Skeleton className="h-96" />
      ) : (
        <div className="space-y-4">
          <section className="bento p-5" aria-label="Departments">
            <h3 className="mb-4 font-semibold">Departments</h3>
            <Departments setup={setup} onSaved={reload} />
          </section>
          <section className="bento p-5" aria-label="Offices">
            <h3 className="mb-4 font-semibold">Offices</h3>
            <Offices setup={setup} onSaved={reload} />
          </section>
        </div>
      )}
    </div>
  )
}

interface OrgSettings {
  emailDomain: string | null
  autoJoinEnabled: boolean
}

/** How people get in: auto-join for the company domain (owner/admin) and join links (HR+). */
export function JoiningSection() {
  const { me } = useAuth()
  const [org, setOrg] = useState<OrgSettings | null>(null)
  const [saving, setSaving] = useState(false)
  const [linksOpen, setLinksOpen] = useState(false)
  const canToggle = !!me?.role && ADMIN_ROLES.includes(me.role)

  useEffect(() => {
    let live = true
    api.get<{ organization: OrgSettings }>('/organization').then(
      (r) => live && setOrg(r.data.organization),
      (err) => live && toast.error(apiErrorMessage(err, 'Could not load the join settings.')),
    )
    return () => {
      live = false
    }
  }, [])

  const toggle = async (on: boolean) => {
    setSaving(true)
    try {
      const { data } = await api.patch<{ organization: OrgSettings }>('/organization', { autoJoinEnabled: on })
      setOrg(data.organization)
      toast.success(on ? 'Auto-join is on' : 'Auto-join is off')
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not change auto-join.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div>
      <SectionTitle title="Join & invite rules">How new people get into the company. Everyone joins as a member; HR reviews the details they fill in.</SectionTitle>
      {!org ? (
        <Skeleton className="h-48" />
      ) : (
        <div className="space-y-4">
          <section className="bento flex items-start gap-4 p-5" aria-label="Auto-join">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{org.emailDomain ? `Auto-join for @${org.emailDomain}` : 'Auto-join'}</p>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {org.emailDomain
                  ? 'Anyone who signs in with a company email joins as a member — no link needed. Their details then wait for review in People.'
                  : 'Needs a workspace that belongs to a company email domain.'}
              </p>
              {!canToggle && (
                <p className="mt-2 inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <Lock className="size-3.5" /> The owner or an admin turns this on or off.
                </p>
              )}
            </div>
            <Switch checked={org.autoJoinEnabled} disabled={!canToggle || saving || !org.emailDomain} onCheckedChange={toggle} aria-label="Auto-join for the company domain" />
          </section>
          <section className="bento flex flex-wrap items-center gap-4 p-5" aria-label="Join links">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">Join links</p>
              <p className="mt-0.5 text-sm text-muted-foreground">One link to post in your company group. It works for up to 3 days, and you can stop it any time.</p>
            </div>
            <Button onClick={() => setLinksOpen(true)}>
              <Link2 /> Join links
            </Button>
          </section>
          {canToggle && <p className="text-xs text-muted-foreground">To invite one person by email with a role, use People & roles.</p>}
        </div>
      )}
      {linksOpen && <JoinLinkDialog onOpenChange={setLinksOpen} onChanged={() => {}} />}
    </div>
  )
}
