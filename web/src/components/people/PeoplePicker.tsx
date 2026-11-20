import { useEffect, useMemo, useState } from 'react'
import { Check, Search } from 'lucide-react'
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
}: {
  selected: string[]
  onChange: (ids: string[]) => void
  exclude?: string[]
  /** Shown when nobody is left to pick (and no search is typed). */
  emptyText?: string
}) {
  const [people, setPeople] = useState<Person[] | null>(null)
  const [query, setQuery] = useState('')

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

  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id])

  return (
    <div>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search people" aria-label="Search people" className="pl-9" />
      </div>
      <ul className="mt-2 max-h-64 space-y-0.5 overflow-y-auto" role="listbox" aria-multiselectable>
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
