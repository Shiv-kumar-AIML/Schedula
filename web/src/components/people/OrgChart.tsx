import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Employee } from '@/types/employee'
import { Skeleton } from '@/components/ui/skeleton'
import { PersonAvatar } from '@/components/people/PersonRow'

interface Node {
  employee: Employee
  reports: Node[]
  size: number
}

/**
 * Builds the reporting tree. People with no manager (or whose manager isn't in the list, e.g.
 * exited) are roots — normally just the CEO. Loops are refused by the API, but a visited set
 * keeps a bad row from hanging the page.
 */
const buildTree = (employees: Employee[]) => {
  const byId = new Map(employees.map((e) => [e.id, e]))
  const children = new Map<string, Employee[]>()
  const roots: Employee[] = []
  for (const e of employees) {
    const parent = e.manager && byId.has(e.manager.id) ? e.manager.id : null
    if (parent) children.set(parent, [...(children.get(parent) ?? []), e])
    else roots.push(e)
  }
  const seen = new Set<string>()
  const toNode = (e: Employee): Node => {
    seen.add(e.id)
    const reports = (children.get(e.id) ?? []).filter((c) => !seen.has(c.id)).sort((a, b) => a.name.localeCompare(b.name)).map(toNode)
    return { employee: e, reports, size: reports.reduce((n, r) => n + 1 + r.size, 0) }
  }
  // The biggest tree first: the CEO's, then anyone not yet placed under someone.
  return roots.map(toNode).sort((a, b) => b.size - a.size || a.employee.name.localeCompare(b.employee.name))
}

function PersonCard({ employee, highlight }: { employee: Employee; highlight?: boolean }) {
  return (
    <div className={cn('bento flex min-w-0 items-center gap-3 px-3 py-2.5', highlight && 'tile-4')}>
      <PersonAvatar person={employee} className="size-9" />
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold">
          {employee.name}
          {employee.status === 'INVITED' && <span className="ml-2 rounded bg-rose/15 px-1.5 text-[10px] font-semibold text-rose-text">Joining</span>}
        </p>
        <p className="truncate text-xs text-muted-foreground">{[employee.designation, employee.department?.name].filter(Boolean).join(' · ') || employee.workEmail}</p>
      </div>
    </div>
  )
}

function Branch({ node, depth, meId }: { node: Node; depth: number; meId: string | null }) {
  // The first two levels start open; deeper teams open on demand.
  const [open, setOpen] = useState(depth < 2)
  const hasReports = node.reports.length > 0
  return (
    <li className="relative">
      <div className="flex items-center gap-1.5">
        {hasReports ? (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-label={`${open ? 'Hide' : 'Show'} ${node.employee.name}'s team`}
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
          >
            {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          </button>
        ) : (
          <span className="size-7 shrink-0" />
        )}
        <div className="min-w-0 flex-1 sm:max-w-sm">
          <PersonCard employee={node.employee} highlight={node.employee.userId === meId} />
        </div>
        {hasReports && (
          <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">
            {node.reports.length} direct{node.size > node.reports.length ? ` · ${node.size} in all` : ''}
          </span>
        )}
      </div>
      {hasReports && open && (
        <ul className="mt-2 ml-3.5 space-y-2 border-l border-edge pl-4 sm:ml-[1.4rem] sm:pl-6">
          {node.reports.map((r) => (
            <Branch key={r.employee.id} node={r} depth={depth + 1} meId={meId} />
          ))}
        </ul>
      )}
    </li>
  )
}

/** The company as a tree: CEO at the top, then who reports to whom. */
export default function OrgChart({ employees, meId }: { employees: Employee[] | null; meId: string | null }) {
  const roots = useMemo(() => (employees ? buildTree(employees) : null), [employees])
  if (!roots) return <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-14 max-w-sm" />)}</div>
  if (!roots.length) return <div className="panel p-8 text-center text-sm text-muted-foreground">Nobody here yet.</div>
  const unplaced = roots.filter((r) => r.reports.length === 0)
  const trees = roots.filter((r) => r.reports.length > 0)
  return (
    <div className="space-y-6">
      {trees.length === 0 && (
        <p className="text-sm text-muted-foreground">Nobody has a manager set yet. Set “Reports to” when you add or edit people, and the chart builds itself.</p>
      )}
      <ul className="space-y-2">
        {trees.map((t) => (
          <Branch key={t.employee.id} node={t} depth={0} meId={meId} />
        ))}
      </ul>
      {unplaced.length > 0 && (
        <section>
          <h3 className="mb-2 text-xs font-bold tracking-wide text-muted-foreground uppercase">{trees.length ? 'No manager set' : 'Everyone'}</h3>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {unplaced.map((n) => (
              <li key={n.employee.id}>
                <PersonCard employee={n.employee} highlight={n.employee.userId === meId} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
