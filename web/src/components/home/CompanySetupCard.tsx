import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Building2, X } from 'lucide-react'
import api from '@/lib/api'
import { useAuth } from '@/contexts/AuthContext'
import { PEOPLE_ADMIN_ROLES } from '@/types/auth'
import type { CompanySetup } from '@/types/employee'
import { Button } from '@/components/ui/button'

const dismissKey = (orgId: string) => `skedula.setupDismissed.${orgId}`

/** For owners, admins and HR: a nudge to finish the company setup until it's done (or hidden). */
export default function CompanySetupCard() {
  const { me } = useAuth()
  const orgId = me?.organization?.id
  const allowed = !!me?.role && PEOPLE_ADMIN_ROLES.includes(me.role)
  const [left, setLeft] = useState<number | null>(null)
  const [hidden, setHidden] = useState(() => {
    try {
      return !!orgId && localStorage.getItem(dismissKey(orgId)) === '1'
    } catch {
      return false
    }
  })
  useEffect(() => {
    if (!allowed || hidden) return
    api
      .get<CompanySetup>('/company/setup')
      .then((r) => setLeft(Object.values(r.data.steps).filter((done) => !done).length))
      .catch(() => setLeft(null))
  }, [allowed, hidden])
  if (!allowed || hidden || !left) return null
  const hide = () => {
    setHidden(true)
    try {
      if (orgId) localStorage.setItem(dismissKey(orgId), '1')
    } catch {
      /* only a convenience */
    }
  }
  return (
    <section className="panel flex flex-wrap items-center gap-3 p-4" aria-label="Company setup">
      <span className="bg-brand-gradient flex size-9 shrink-0 items-center justify-center rounded-lg text-white">
        <Building2 className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">Finish setting up {me?.organization?.name}</p>
        <p className="text-xs text-muted-foreground">
          {left} step{left === 1 ? '' : 's'} left: offices, departments, leave year and an HR person. They make the org chart and the Add employee form useful.
        </p>
      </div>
      <Button size="sm" render={<Link to="/app/company/setup" />} nativeButton={false}>
        Continue setup
      </Button>
      <Button size="icon-sm" variant="ghost" aria-label="Hide setup reminder" onClick={hide}>
        <X />
      </Button>
    </section>
  )
}
