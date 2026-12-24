import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Link2, MessageSquare, MoreHorizontal, Search } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { copyText, daysUntil, formatDay, tenure } from '@/lib/employees'
import { openDirectChat } from '@/lib/openChat'
import { apiErrorMessage, cn } from '@/lib/utils'
import { useAuth } from '@/contexts/AuthContext'
import type { Employee } from '@/types/employee'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { PersonAvatar } from '@/components/people/PersonRow'

type Filter = 'all' | 'waiting' | 'review'

/** The status pill: Active, or for someone not joined yet, how their link stands (design B2). */
function StatusBadge({ employee, canManage }: { employee: Employee; canManage: boolean }) {
  // Colleagues only need to know who isn’t here yet; review and notice are HR’s business.
  if (!canManage && employee.status !== 'INVITED') return null
  if (employee.status === 'INVITED') {
    const state = employee.invite?.state
    const late = employee.joiningDate ? daysUntil(employee.joiningDate) <= 3 : false
    const label = state === 'expired' ? 'Link expired' : state === 'cancelled' ? 'Invite cancelled' : late ? 'Not joined yet' : 'Invited · link sent'
    const red = state === 'expired' || state === 'cancelled' || late
    return <span className={cn('rounded-md px-2 py-0.5 text-2xs font-semibold whitespace-nowrap', red ? 'bg-destructive/10 text-destructive' : 'bg-rose/15 text-rose-text')}>{label}</span>
  }
  if (employee.needsReview) return <span className="rounded-md bg-rose/15 px-2 py-0.5 text-2xs font-semibold whitespace-nowrap text-rose-text">Needs review</span>
  if (employee.status === 'NOTICE') return <span className="rounded-md bg-rose/15 px-2 py-0.5 text-2xs font-semibold text-rose-text">Notice period</span>
  return <span className="rounded-md bg-mint/15 px-2 py-0.5 text-2xs font-semibold text-mint">Active</span>
}

const joiningText = (e: Employee) => {
  if (!e.joiningDate) return '—'
  if (e.status === 'INVITED') {
    const d = daysUntil(e.joiningDate)
    const when = formatDay(e.joiningDate, { day: 'numeric', month: 'short' })
    return d > 0 ? `${when} · in ${d} day${d === 1 ? '' : 's'}` : d === 0 ? `${when} · today` : `${when} · ${-d} day${d === -1 ? '' : 's'} ago`
  }
  return tenure(e.joiningDate)
}

/** Joining-link actions for someone who hasn't joined: a new link (copied) or cancel. */
function InviteActions({ employee, onChanged }: { employee: Employee; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const newLink = async () => {
    setBusy(true)
    try {
      const { data } = await api.post<{ url: string }>(`/employees/${encodeURIComponent(employee.id)}/joining-link`)
      const copied = await copyText(data.url)
      toast.success(copied ? 'New invite link copied' : 'New invite link made', {
        description: copied ? `Send it to ${employee.workEmail}. The old link no longer works.` : data.url,
      })
      onChanged()
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not make a new link.'))
    } finally {
      setBusy(false)
    }
  }
  const cancel = async () => {
    try {
      await api.delete(`/employees/${encodeURIComponent(employee.id)}/joining-link`)
      toast.success('Invite cancelled. Their record stays in People.')
      onChanged()
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not cancel the invite.'))
    }
  }
  return (
    <div className="flex items-center justify-end gap-1">
      <Button size="sm" variant="outline" onClick={newLink} disabled={busy}>
        <Link2 /> {busy ? 'Making…' : 'New link'}
      </Button>
      {employee.invite?.state === 'pending' && (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label={`More for ${employee.name}`} />}>
            <MoreHorizontal />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem variant="destructive" onClick={cancel}>
              Cancel invite
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}

/** Say something to a colleague straight from the directory. */
function MessagePerson({ employee }: { employee: Employee }) {
  const { me } = useAuth()
  const navigate = useNavigate()
  const userId = employee.userId
  if (!userId || userId === me?.user.id || employee.status === 'INVITED') return null
  const open = async () => {
    try {
      navigate(`/app/chat/${await openDirectChat(userId)}`)
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Couldn’t open the chat.'))
    }
  }
  return (
    <Button variant="ghost" size="icon-sm" onClick={() => void open()} aria-label={`Message ${employee.name}`} title={`Message ${employee.name}`}>
      <MessageSquare />
    </Button>
  )
}

/** The company directory (design B2): everyone, with who's still waiting to join. */
/** HR's action on a joined person: review self-entered details, or edit job details. */
function RowEdit({ employee, onEdit }: { employee: Employee; onEdit: (e: Employee) => void }) {
  return employee.needsReview ? (
    <Button size="sm" onClick={() => onEdit(employee)}>
      Review
    </Button>
  ) : (
    <Button size="sm" variant="ghost" onClick={() => onEdit(employee)} aria-label={`Edit ${employee.name}`}>
      Edit
    </Button>
  )
}

export default function EmployeeDirectory({
  employees,
  canManage,
  onChanged,
  onEdit,
}: {
  employees: Employee[] | null
  canManage: boolean
  onChanged: () => void
  onEdit: (employee: Employee) => void
}) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const waiting = employees?.filter((e) => e.status === 'INVITED').length ?? 0
  const review = employees?.filter((e) => e.needsReview).length ?? 0
  const q = query.trim().toLowerCase()
  const shown = (employees ?? []).filter(
    (e) =>
      (filter === 'all' || (filter === 'waiting' ? e.status === 'INVITED' : e.needsReview)) &&
      (!q || [e.name, e.workEmail, e.employeeCode, e.designation, e.department?.name].some((v) => v?.toLowerCase().includes(q))),
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search people" aria-label="Search people" className="pl-9" />
        </div>
        {canManage && (waiting > 0 || review > 0) && (
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Filter">
            {(['all', 'review', 'waiting'] as Filter[])
              .filter((f) => f === 'all' || (f === 'review' ? review > 0 : waiting > 0))
              .map((f) => (
                <Button key={f} size="sm" variant={filter === f ? 'default' : 'outline'} role="radio" aria-checked={filter === f} onClick={() => setFilter(f)}>
                  {f === 'all' ? 'All' : f === 'review' ? `Needs review · ${review}` : `Waiting to join · ${waiting}`}
                </Button>
              ))}
          </div>
        )}
      </div>

      {!employees ? (
        <div className="space-y-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-14" />)}</div>
      ) : shown.length === 0 ? (
        <div className="panel p-8 text-center text-sm text-muted-foreground">{q ? `Nobody matches “${query.trim()}”.` : 'Nobody here yet.'}</div>
      ) : (
        <>
          {/* Phone: one card per person. */}
          <ul className="space-y-2 md:hidden">
            {shown.map((e) => (
              <li key={e.id} className="panel flex items-start gap-3 p-3">
                <PersonAvatar person={e} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-semibold">{e.name}</span>
                    <StatusBadge employee={e} canManage={canManage} />
                  </div>
                  <p className="truncate text-xs text-muted-foreground">{[e.designation, e.department?.name].filter(Boolean).join(' · ') || e.workEmail}</p>
                  <p className="text-xs text-muted-foreground">
                    {[e.employeeCode, e.manager ? `Reports to ${e.manager.name}` : null, e.status !== 'INVITED' && /^\d/.test(joiningText(e)) ? `${joiningText(e)} with us` : joiningText(e)].filter(Boolean).join(' · ')}
                  </p>
                  {canManage && e.status === 'INVITED' && (
                    <div className="mt-2 flex">
                      <InviteActions employee={e} onChanged={onChanged} />
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <MessagePerson employee={e} />
                  {canManage && e.status !== 'INVITED' && <RowEdit employee={e} onEdit={onEdit} />}
                </div>
              </li>
            ))}
          </ul>

          {/* Desktop: a table. */}
          <div className="panel hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-edge text-left text-2xs font-semibold text-muted-foreground">
                  <th className="px-4 py-3">Person</th>
                  <th className="px-3 py-3">Employee ID</th>
                  <th className="px-3 py-3">Designation</th>
                  <th className="px-3 py-3">Reports to</th>
                  <th className="px-3 py-3">With us</th>
                  {canManage && <th className="px-3 py-3">Status</th>}
                  <th className="px-4 py-3" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {shown.map((e) => (
                  <tr key={e.id} className="border-b border-edge/60 last:border-0">
                    <td className="px-4 py-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <PersonAvatar person={e} />
                        <div className="min-w-0">
                          <p className="truncate font-semibold">{e.name}</p>
                          <p className="truncate text-xs text-muted-foreground">{e.workEmail}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap tabular-nums">{e.employeeCode ?? <span className="text-muted-foreground">—</span>}</td>
                    <td className="px-3 py-3">
                      <p>{e.designation ?? <span className="text-muted-foreground">—</span>}</p>
                      {e.department && <p className="text-xs text-muted-foreground">{e.department.name}</p>}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">{e.manager?.name ?? <span className="text-muted-foreground">—</span>}</td>
                    <td className="px-3 py-3 whitespace-nowrap">{joiningText(e)}</td>
                    {canManage && (
                      <td className="px-3 py-3">
                        <StatusBadge employee={e} canManage />
                      </td>
                    )}
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <MessagePerson employee={e} />
                        {canManage && (e.status === 'INVITED' ? <InviteActions employee={e} onChanged={onChanged} /> : <RowEdit employee={e} onEdit={onEdit} />)}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
