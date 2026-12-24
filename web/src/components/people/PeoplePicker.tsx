import { useEffect, useMemo, useState } from 'react'
import { Check, Search, X } from 'lucide-react'
import api from '@/lib/api'
import { cn } from '@/lib/utils'
import type { Person } from '@/types/team'
import { Input } from '@/components/ui/input'
import { PersonAvatar } from './PersonRow'

// Pick workspace members (checkbox list with search). `exclude` hides people already chosen
// elsewhere, e.g. current team members.
export default function PeoplePicker({
  selected,
  onChange,
  exclude = [],
  emptyText = 'Everyone is already here.',
  compact = false,
}: {
  selected: string[]
  onChange: (ids: string[]) => void
  exclude?: string[]
  /** Shown when nobody is left to pick (and no search is typed). */
  emptyText?: string
  /** People already chosen when it opens: show only them until the search is used. */
  compact?: boolean
}) {
  const [people, setPeople] = useState<Person[] | null>(null)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(!compact || selected.length === 0)

  useEffect(() => {
    api
      .get<{ members: Person[] }>('/members')
      .then(({ data }) => setPeople(data.members))
      .catch(() => setPeople([]))
  }, [])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (people ?? []).filter(
      (p) => !exclude.includes(p.userId) && (!q || p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q)),
    )
  }, [people, query, exclude])

  const chosen = (people ?? []).filter((p) => selected.includes(p.userId))
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id])

  return (
    <div>
      {chosen.length > 0 && (
        <ul className="mb-2 flex max-h-24 flex-wrap gap-1.5 overflow-y-auto" aria-label="Chosen">
          {chosen.map((p) => (
            <li key={p.userId} className="flex items-center gap-1.5 rounded-full border border-edge bg-brand-soft py-0.5 pr-1 pl-0.5 text-xs font-medium">
              <PersonAvatar person={p} className="size-6" />
              {p.name}
              <button type="button" aria-label={`Remove ${p.name}`} onClick={() => toggle(p.userId)} className="flex size-5 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground">
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={query} onChange={(e) => setQuery(e.target.value)} onFocus={() => setOpen(true)} placeholder={open ? 'Search people' : 'Add someone else'} aria-label="Search people" className="pl-9" />
      </div>
      <ul hidden={!open} className="mt-2 max-h-52 space-y-0.5 overflow-y-auto" role="listbox" aria-label="People" aria-multiselectable>
        {people === null && <li className="py-6 text-center text-sm text-muted-foreground">Loading…</li>}
        {people !== null && visible.length === 0 && (
          <li className="py-6 text-center text-sm text-muted-foreground">{query ? 'Nobody matches that.' : emptyText}</li>
        )}
        {visible.map((person) => {
          const on = selected.includes(person.userId)
          return (
            <li key={person.userId}>
              <button
                type="button"
                role="option"
                aria-selected={on}
                onClick={() => toggle(person.userId)}
                className={cn('flex w-full items-center gap-3 rounded-md px-2 py-2 text-left hover:bg-muted', on && 'bg-accent')}
              >
                <PersonAvatar person={person} className="size-8" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{person.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{person.email}</span>
                </span>
                <span className={cn('flex size-5 items-center justify-center rounded border', on ? 'border-brand bg-brand text-primary-foreground' : 'border-input')}>
                  {on && <Check className="size-3.5" />}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
