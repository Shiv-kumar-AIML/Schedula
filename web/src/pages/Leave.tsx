import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Plus, SlidersHorizontal, X } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { useAuth } from '@/contexts/AuthContext'
import { usePageTitle } from '@/hooks/usePageTitle'
import { apiErrorMessage, cn } from '@/lib/utils'
import { PEOPLE_ADMIN_ROLES, MANAGER_ROLES } from '@/types/auth'
import { LEAVE_CHANGED_EVENT, STATUS_LABELS, daysText, ruleChips, type LeaveBalances, type LeaveRequest, type LeaveType, type LeaveView } from '@/types/leave'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import PageHeader from '@/components/shared/PageHeader'
import ApplyLeaveDialog from '@/components/leave/ApplyLeaveDialog'
import AdjustDialog from '@/components/leave/AdjustDialog'

const dayLabel = (d: string) => new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`))
const plainDay = (d: string, year = false) =>
  new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', ...(year && { year: 'numeric' as const }), timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`))
const rangeLabel = (r: LeaveRequest) => (r.startDate === r.endDate ? dayLabel(r.startDate) : `${dayLabel(r.startDate)} – ${dayLabel(r.endDate)}`)

const EMPTY: Record<LeaveView, string> = {
  mine: 'No leave yet this year. Press Apply for leave when you need a day off.',
  approvals: 'Nothing to approve right now.',
  team: 'No leave from your team yet.',
  all: 'No leave in the company yet.',
}

const STATUS_TONE: Record<LeaveRequest['status'], string> = {
  PENDING: 'bg-rose/15 text-rose-text',
  APPROVED: 'bg-mint/15 text-mint',
  REJECTED: 'bg-destructive/10 text-destructive',
  CANCELLED: 'bg-muted text-muted-foreground',
}

function RequestRow({ r, view, busy, onDecide, onCancel }: { r: LeaveRequest; view: LeaveView; busy: boolean; onDecide: (approve: boolean) => void; onCancel: () => void }) {
  return (
    <li className="panel flex flex-wrap items-center gap-3 p-3">
      <span className="size-2.5 shrink-0 rounded-full" style={{ background: r.leaveType.color ?? 'var(--brand)' }} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">
          {view !== 'mine' && <span>{r.employee.name} · </span>}
          {r.leaveType.name} · {daysText(r.days)}
        </p>
        <p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
          <span>{rangeLabel(r)}</span>
          {r.sandwichDays > 0 && <span>includes {daysText(r.sandwichDays)} of weekend or holiday</span>}
          {r.reason && <span className="max-w-64 truncate">“{r.reason}”</span>}
          {r.status === 'PENDING' && r.approver && view === 'mine' && <span>with {r.approver}</span>}
          {r.decidedBy && r.status !== 'PENDING' && <span>by {r.decidedBy}</span>}
          {r.decisionNote && <span className="max-w-64 truncate">— {r.decisionNote}</span>}
        </p>
      </div>
      <span className={cn('rounded-md px-2 py-0.5 text-2xs font-semibold', STATUS_TONE[r.status])}>{STATUS_LABELS[r.status]}</span>
      {r.canDecide && (
        <div className="flex gap-1.5">
          <Button size="sm" disabled={busy} onClick={() => onDecide(true)}>
            <Check /> Approve
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => onDecide(false)}>
            <X /> Decline
          </Button>
        </div>
      )}
      {r.canCancel && !r.canDecide && (
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      )}
    </li>
  )
}

/** Leave: your balances under the company's rules, applying, and approving your reports' (docs/18_LEAVE.md). */
export default function Leave() {
  usePageTitle('Leave')
  const { me } = useAuth()
  const role = me?.role
  const peopleAdmin = !!role && PEOPLE_ADMIN_ROLES.includes(role)
  const manager = !!role && MANAGER_ROLES.includes(role)
  const [view, setView] = useState<LeaveView>('mine')
  const [balances, setBalances] = useState<LeaveBalances | null>(null)
  const [types, setTypes] = useState<LeaveType[]>([])
  const [requests, setRequests] = useState<LeaveRequest[] | null>(null)
  const [waiting, setWaiting] = useState(0)
  const [applying, setApplying] = useState<string | null>(null)
  const [adjusting, setAdjusting] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(
    (v: LeaveView, live: () => boolean = () => true) => {
      Promise.all([api.get<LeaveBalances>('/leave/balances'), api.get<{ leaveTypes: LeaveType[] }>('/leave/types'), api.get<{ requests: LeaveRequest[]; approvalsWaiting: number }>('/leave/requests', { params: { view: v } })])
        .then(([b, t, r]) => {
          if (!live()) return
          setBalances(b.data)
          setTypes(t.data.leaveTypes)
          setRequests(r.data.requests)
          setWaiting(r.data.approvalsWaiting)
        })
        .catch((err) => {
          if (!live()) return
          toast.error(apiErrorMessage(err, 'Could not load leave.'))
          setRequests([])
        })
    },
    [],
  )

  useEffect(() => {
    let live = true
    load(view, () => live)
    const onRemote = () => load(view, () => live)
    window.addEventListener(LEAVE_CHANGED_EVENT, onRemote)
    return () => {
      live = false
      window.removeEventListener(LEAVE_CHANGED_EVENT, onRemote)
    }
  }, [load, view])

  const decide = async (r: LeaveRequest, approve: boolean) => {
    setBusy(r.id)
    try {
      await api.post(`/leave/requests/${encodeURIComponent(r.id)}/decision`, { approve })
      toast.success(`${approve ? 'Approved' : 'Declined'}. ${r.employee.name.split(' ')[0]} has been told.`)
      load(view)
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not save the decision.'))
    } finally {
      setBusy(null)
    }
  }

  const cancel = async (r: LeaveRequest) => {
    setBusy(r.id)
    try {
      await api.post(`/leave/requests/${encodeURIComponent(r.id)}/cancel`)
      toast.success(r.status === 'APPROVED' ? 'Leave cancelled — the days are back in the balance.' : 'Request withdrawn')
      load(view)
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not cancel.'))
    } finally {
      setBusy(null)
    }
  }

  const typeOf = (id: string) => types.find((t) => t.id === id)
  const probation = balances?.employee.onProbationUntil

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Leave"
        subtitle={balances ? `${plainDay(balances.leaveYear.start, true)} – ${plainDay(balances.leaveYear.end, true)}` : 'Your balances and requests.'}
        actions={
          <div className="flex flex-wrap gap-2">
            {peopleAdmin && (
              <Button size="lg" variant="outline" onClick={() => setAdjusting(true)}>
                <SlidersHorizontal /> Change a balance
              </Button>
            )}
            <Button size="lg" disabled={!balances?.balances.length} onClick={() => setApplying('')}>
              <Plus /> Apply for leave
            </Button>
          </div>
        }
      />

      {probation && <p className="mb-4 rounded-xl bg-rose/10 px-3 py-2 text-sm text-rose-text">You’re on probation until {dayLabel(probation)}. Some leave types open after that.</p>}

      {!balances ? (
        <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-32" />)}</div>
      ) : balances.balances.length === 0 ? (
        <div className="panel mb-6 flex flex-wrap items-center gap-x-4 gap-y-3 p-6 text-sm text-muted-foreground">
          <p className="min-w-0 flex-1 basis-60">Your company hasn’t set up leave types yet. {peopleAdmin ? 'Add them once, and everyone can apply.' : 'HR sets them up; they’ll appear here.'}</p>
          {peopleAdmin && (
            <Button size="sm" nativeButton={false} render={<Link to="/app/settings/leave" />}>
              Set up leave types
            </Button>
          )}
        </div>
      ) : (
        <ul className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Balances">
          {balances.balances.map((b) => {
            const t = typeOf(b.leaveType.id)
            return (
              <li key={b.leaveType.id} className="bento flex flex-col p-4">
                <div className="flex items-center gap-2">
                  <span className="size-2.5 rounded-full" style={{ background: b.leaveType.color ?? 'var(--brand)' }} aria-hidden />
                  <h2 className="min-w-0 flex-1 truncate font-semibold">{b.leaveType.name}</h2>
                  <Button size="sm" variant="outline" onClick={() => setApplying(b.leaveType.id)}>
                    Apply
                  </Button>
                </div>
                <p className="mt-2 text-3xl font-semibold tracking-tight tabular-nums">
                  {b.leaveType.unlimited ? <span className="text-xl">When needed</span> : b.available}
                  {!b.leaveType.unlimited && <span className="ml-1.5 text-sm font-normal tracking-normal text-muted-foreground">{b.available === 1 ? 'day left' : 'days left'}</span>}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {daysText(b.used)} used{b.pending ? ` · ${daysText(b.pending)} waiting` : ''}
                  {b.carriedForward ? ` · ${daysText(b.carriedForward)} carried` : ''}
                </p>
                {b.nextCredit && !b.leaveType.unlimited && (
                  <p className="mt-1 text-xs font-medium text-brand-text">
                    +{daysText(b.nextCredit.days)} on {plainDay(b.nextCredit.on)}
                  </p>
                )}
                {b.why && b.credited + b.carriedForward < 1 && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {b.why}
                    {peopleAdmin && ' Wrong joining date? Fix it in People.'}
                  </p>
                )}
                {t && (
                  <div className="mt-3 flex flex-wrap gap-1">
                    {ruleChips(t)
                      .slice(1)
                      .map((c) => (
                        <span key={c} className="rounded-md bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground">
                          {c}
                        </span>
                      ))}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {manager || peopleAdmin || waiting > 0 ? (
      <Tabs value={view} onValueChange={(v) => (setRequests(null), setView(v as LeaveView))} className="mb-4">
        <TabsList>
          <TabsTrigger value="mine">My leave</TabsTrigger>
          {(manager || waiting > 0) && (
            <TabsTrigger value="approvals">
              To approve{waiting > 0 && <span className="ml-1.5 rounded-full bg-brand-soft px-1.5 text-2xs font-semibold text-brand-text tabular-nums">{waiting}</span>}
            </TabsTrigger>
          )}
          {manager && <TabsTrigger value="team">Team</TabsTrigger>}
          {peopleAdmin && <TabsTrigger value="all">Everyone</TabsTrigger>}
        </TabsList>
      </Tabs>
      ) : (
        <h2 className="mb-3 font-semibold">My leave</h2>
      )}

      {!requests ? (
        <div className="space-y-2">{[0, 1].map((i) => <Skeleton key={i} className="h-16" />)}</div>
      ) : requests.length === 0 ? (
        <div className="panel p-8 text-center text-sm text-muted-foreground">{EMPTY[view]}</div>
      ) : (
        <ul className="space-y-2">
          {requests.map((r) => (
            <RequestRow key={r.id} r={r} view={view} busy={busy === r.id} onDecide={(a) => void decide(r, a)} onCancel={() => void cancel(r)} />
          ))}
        </ul>
      )}

      {applying !== null && balances && (
        <ApplyLeaveDialog
          balances={balances.balances}
          defaultTypeId={applying || undefined}
          onOpenChange={(o) => !o && setApplying(null)}
          onApplied={(r) => {
            toast.success(r.status === 'APPROVED' ? `${r.leaveType.name} booked` : `Applied. ${r.approver ? `${r.approver.split(' ')[0]} has` : 'HR has'} been told.`)
            load(view)
          }}
        />
      )}
      {adjusting && <AdjustDialog onOpenChange={setAdjusting} onDone={() => (toast.success('Balance changed. They’ve been told.'), load(view))} />}
    </div>
  )
}
