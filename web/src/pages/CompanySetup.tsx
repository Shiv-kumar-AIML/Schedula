import { useCallback, useEffect, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { Check } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { apiErrorMessage, cn } from '@/lib/utils'
import { useAuth } from '@/contexts/AuthContext'
import { PEOPLE_ADMIN_ROLES } from '@/types/auth'
import type { CompanySetup as Setup } from '@/types/employee'
import { Skeleton } from '@/components/ui/skeleton'
import PageHeader from '@/components/shared/PageHeader'
import { Basics, Departments, LeaveAndHr, Offices } from '@/components/company/CompanyForms'

type StepKey = 'basics' | 'locations' | 'departments' | 'leaveAndHr'

const STEPS: { key: StepKey; title: string; hint: (s: Setup) => string }[] = [
  { key: 'basics', title: 'Company basics', hint: (s) => [s.organization.emailDomain ? `@${s.organization.emailDomain}` : null, s.organization.timezone].filter(Boolean).join(' · ') },
  { key: 'locations', title: 'Offices', hint: (s) => (s.locations.length ? s.locations.map((l) => l.name).join(', ') : 'Where people work') },
  { key: 'departments', title: 'Departments', hint: (s) => (s.departments.length ? `${s.departments.length} added` : 'The structure on your org chart') },
  { key: 'leaveAndHr', title: 'Leave year & HR person', hint: () => 'When leave resets; who runs people ops' },
]

/** First-run "Set up <company>" (design A). Every step is optional and can be changed later. */
export default function CompanySetup() {
  const { me } = useAuth()
  const [setup, setSetup] = useState<Setup | null>(null)
  const [active, setActive] = useState<StepKey | null>(null)
  const allowed = !!me?.role && PEOPLE_ADMIN_ROLES.includes(me.role)

  const apply = useCallback((data: Setup) => {
    setSetup(data)
    setActive((a) => a ?? STEPS.find((s) => !data.steps[s.key])?.key ?? 'basics')
  }, [])
  const fail = (err: unknown) => toast.error(apiErrorMessage(err, 'Could not load the company setup.'))
  const load = useCallback(() => {
    api.get<Setup>('/company/setup').then((r) => apply(r.data), fail)
  }, [apply])

  useEffect(() => {
    if (!allowed) return
    let live = true
    api.get<Setup>('/company/setup').then((r) => live && apply(r.data), (err) => live && fail(err))
    return () => {
      live = false
    }
  }, [allowed, apply])

  if (!allowed) return <Navigate to="/app" replace />
  const doneCount = setup ? STEPS.filter((s) => setup.steps[s.key]).length : 0
  const step = STEPS.find((s) => s.key === active)

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title={`Set up ${me?.organization?.name ?? 'your company'}`}
        subtitle="Four short steps for the people side of Skedula. You can change all of it later."
        actions={
          setup && (
            <div className="w-56">
              <div className="mb-1 flex justify-between text-xs font-semibold">
                <span>
                  {doneCount} of {STEPS.length} done
                </span>
                <span className="text-muted-foreground">{Math.round((doneCount / STEPS.length) * 100)}%</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div className="bg-brand-gradient h-full transition-[width] motion-reduce:transition-none" style={{ width: `${(doneCount / STEPS.length) * 100}%` }} />
              </div>
            </div>
          )
        }
      />
      {!setup ? (
        <Skeleton className="h-80" />
      ) : (
        <div className="grid gap-4 md:grid-cols-[260px_minmax(0,1fr)]">
          <ol className="panel h-fit p-2">
            {STEPS.map((s) => {
              const done = setup.steps[s.key]
              return (
                <li key={s.key}>
                  <button
                    type="button"
                    onClick={() => setActive(s.key)}
                    aria-current={active === s.key ? 'step' : undefined}
                    className={cn('flex w-full items-start gap-3 rounded-lg p-2.5 text-left hover:bg-muted', active === s.key && 'bg-brand-soft hover:bg-brand-soft')}
                  >
                    <span className={cn('mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md border', done ? 'border-mint bg-mint text-white' : 'border-edge bg-card')}>
                      {done && <Check className="size-3.5" />}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold">{s.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">{s.hint(setup)}</span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ol>
          <section className="panel p-5" aria-label={step?.title}>
            <h2 className="mb-4 text-lg font-semibold">{step?.title}</h2>
            {active === 'basics' && <Basics setup={setup} onSaved={load} />}
            {active === 'locations' && <Offices setup={setup} onSaved={load} />}
            {active === 'departments' && <Departments setup={setup} onSaved={load} />}
            {active === 'leaveAndHr' && <LeaveAndHr setup={setup} onSaved={load} />}
          </section>
        </div>
      )}
    </div>
  )
}
