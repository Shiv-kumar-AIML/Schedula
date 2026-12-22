import { useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { apiErrorMessage, cn } from '@/lib/utils'
import type { CompanySetup as Setup, Department } from '@/types/employee'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import FormField from '@/components/shared/FormField'

// The company's structure and HR settings, as forms. Used by the first-run Company setup page
// and by Settings → Company (General, Departments & offices).

const MONTHS = Array.from({ length: 12 }, (_, i) =>
  new Date(Date.UTC(2000, i, 1)).toLocaleDateString([], {
    month: 'long',
    timeZone: 'UTC',
  }),
)
const WEEKDAYS = [
  { n: 1, short: 'Mon' },
  { n: 2, short: 'Tue' },
  { n: 3, short: 'Wed' },
  { n: 4, short: 'Thu' },
  { n: 5, short: 'Fri' },
  { n: 6, short: 'Sat' },
  { n: 0, short: 'Sun' },
]
const SUGGESTED_DEPARTMENTS = ['Engineering', 'Design', 'Product', 'Sales', 'Marketing', 'Finance', 'People & Operations', 'Support']

const zones = () => (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? []

export function TimezoneSelect({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  const list = useMemo(() => {
    const all = zones()
    return all.includes(value) ? all : [value, ...all]
  }, [value])
  return (
    <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      {list.map((z) => (
        <NativeSelectOption key={z} value={z}>
          {z.replace(/_/g, ' ')}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  )
}

export function Basics({ setup, onSaved }: { setup: Setup; onSaved: () => void }) {
  const [name, setName] = useState(setup.organization.name)
  const [timezone, setTimezone] = useState(setup.organization.timezone)
  const [nameError, setNameError] = useState('')
  const [saving, setSaving] = useState(false)
  const changed = name.trim() !== setup.organization.name || timezone !== setup.organization.timezone
  const save = async () => {
    const trimmed = name.trim()
    if (trimmed.length < 2) return setNameError('Enter the company’s name.')
    if (trimmed.includes('@')) return setNameError('Use your company’s name (like Shiva Roots), not an email address.')
    setSaving(true)
    try {
      await api.patch('/company/settings', {
        ...(trimmed !== setup.organization.name ? { name: trimmed } : {}),
        timezone,
      })
      toast.success('Saved')
      onSaved()
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not save.'))
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField
          id="co-name"
          label="Company name"
          value={name}
          error={nameError}
          maxLength={120}
          onChange={(e) => {
            setName(e.target.value)
            setNameError('')
          }}
        />
        <div className="space-y-1.5">
          <Label>Email domain</Label>
          <p className="flex h-11 items-center rounded-[9px] border border-edge bg-muted/50 px-3 text-sm">
            {setup.organization.emailDomain ? `@${setup.organization.emailDomain}` : 'Any email (legacy workspace)'}
          </p>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">Only people with this domain can join. It’s fixed when the workspace is created.</p>
      <div className="space-y-1.5">
        <Label htmlFor="co-tz">Company timezone</Label>
        <TimezoneSelect id="co-tz" value={timezone} onChange={setTimezone} />
        <p className="text-xs text-muted-foreground">The default for people who haven’t set their own, and for new offices.</p>
      </div>
      <Button onClick={save} disabled={saving || !changed}>
        {saving ? 'Saving…' : 'Save'}
      </Button>
    </div>
  )
}

export function Offices({ setup, onSaved }: { setup: Setup; onSaved: () => void }) {
  const [name, setName] = useState('')
  const [city, setCity] = useState('')
  const [timezone, setTimezone] = useState(setup.organization.timezone)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const add = async (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim()) return setError('Give the office a name, e.g. Bengaluru or Remote.')
    setSaving(true)
    try {
      await api.post('/company/locations', {
        name: name.trim(),
        city: city.trim() || null,
        timezone,
      })
      setName('')
      setCity('')
      onSaved()
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not add the office.'))
    } finally {
      setSaving(false)
    }
  }
  const remove = async (id: string) => {
    try {
      await api.delete(`/company/locations/${encodeURIComponent(id)}`)
      onSaved()
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not delete the office.'))
    }
  }
  return (
    <div className="space-y-4">
      {setup.locations.length > 0 && (
        <ul className="space-y-1.5">
          {setup.locations.map((l) => (
            <li key={l.id} className="flex items-center gap-3 rounded-[9px] border border-edge bg-card px-3 py-2 text-sm">
              <span className="flex-1 font-medium">{l.name}</span>
              <span className="text-xs text-muted-foreground">{[l.city, l.timezone.replace(/_/g, ' ')].filter(Boolean).join(' · ')}</span>
              <Button size="icon-sm" variant="ghost" aria-label={`Delete ${l.name}`} onClick={() => remove(l.id)}>
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={add} noValidate className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="loc-name">Office name</Label>
          <Input id="loc-name" value={name} placeholder="e.g. Bengaluru, Remote" aria-invalid={!!error} onChange={(e) => (setName(e.target.value), setError(''))} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="loc-city">City (optional)</Label>
          <Input id="loc-city" value={city} onChange={(e) => setCity(e.target.value)} />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="loc-tz">Timezone</Label>
          <TimezoneSelect id="loc-tz" value={timezone} onChange={setTimezone} />
        </div>
        {error && <p className="text-sm text-destructive sm:col-span-2">{error}</p>}
        <div className="sm:col-span-2">
          <Button type="submit" variant="outline" disabled={saving}>
            <Plus /> {saving ? 'Adding…' : 'Add office'}
          </Button>
        </div>
      </form>
    </div>
  )
}

export function Departments({ setup, onSaved }: { setup: Setup; onSaved: () => void }) {
  const [name, setName] = useState('')
  const [parentId, setParentId] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  // Parents first, children indented under them.
  const ordered = useMemo(() => {
    const children = new Map<string | null, Department[]>()
    for (const d of setup.departments) children.set(d.parentId, [...(children.get(d.parentId) ?? []), d])
    const out: { d: Department; depth: number }[] = []
    const walk = (parent: string | null, depth: number) => {
      for (const d of children.get(parent) ?? []) {
        out.push({ d, depth })
        if (depth < 6) walk(d.id, depth + 1)
      }
    }
    walk(null, 0)
    return out
  }, [setup.departments])

  const create = async (deptName: string, parent: string | null) => {
    setSaving(true)
    try {
      await api.post('/company/departments', {
        name: deptName,
        parentId: parent,
      })
      setName('')
      onSaved()
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not add the department.'))
    } finally {
      setSaving(false)
    }
  }
  const add = (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim()) return setError('Enter a department name.')
    void create(name.trim(), parentId || null)
  }
  const remove = async (id: string) => {
    try {
      await api.delete(`/company/departments/${encodeURIComponent(id)}`)
      onSaved()
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not delete the department.'))
    }
  }
  const taken = new Set(setup.departments.map((d) => d.name.toLowerCase()))
  const suggestions = SUGGESTED_DEPARTMENTS.filter((s) => !taken.has(s.toLowerCase())).slice(0, 4)

  return (
    <div className="space-y-4">
      {ordered.length > 0 && (
        <ul className="space-y-1.5">
          {ordered.map(({ d, depth }) => (
            <li key={d.id} className="flex items-center gap-3 rounded-[9px] border border-edge bg-card px-3 py-2 text-sm" style={{ marginLeft: depth * 20 }}>
              <span className="flex-1 font-medium">
                {depth > 0 && <span className="mr-1 text-muted-foreground">↳</span>}
                {d.name}
              </span>
              <span className="text-xs text-muted-foreground">
                {d.employeeCount} {d.employeeCount === 1 ? 'person' : 'people'}
                {d.head ? ` · head ${d.head.name}` : ''}
              </span>
              <Button size="icon-sm" variant="ghost" aria-label={`Delete ${d.name}`} disabled={d.employeeCount > 0} onClick={() => remove(d.id)}>
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={add} noValidate className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
        <div className="space-y-1.5">
          <Label htmlFor="dept-name">Department</Label>
          <Input id="dept-name" value={name} placeholder="e.g. Engineering" aria-invalid={!!error} onChange={(e) => (setName(e.target.value), setError(''))} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="dept-parent">Inside</Label>
          <NativeSelect id="dept-parent" value={parentId} onChange={(e) => setParentId(e.target.value)}>
            <NativeSelectOption value="">Top level</NativeSelectOption>
            {ordered.map(({ d, depth }) => (
              <NativeSelectOption key={d.id} value={d.id}>
                {'  '.repeat(depth)}
                {d.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <Button type="submit" variant="outline" className="h-11" disabled={saving}>
          <Plus /> Add
        </Button>
        {error && <p className="text-sm text-destructive sm:col-span-3">{error}</p>}
      </form>
      {suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">Quick add:</span>
          {suggestions.map((s) => (
            <button key={s} type="button" disabled={saving} onClick={() => create(s, null)} className="min-h-8 rounded-lg border border-edge bg-card px-2.5 text-xs font-medium hover:bg-muted">
              + {s}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function LeaveAndHr({ setup, onSaved }: { setup: Setup; onSaved: () => void }) {
  const [month, setMonth] = useState(setup.organization.leaveYearStartMonth)
  const [weekend, setWeekend] = useState<number[]>(setup.organization.weekendDays)
  const [saving, setSaving] = useState(false)
  const changed = month !== setup.organization.leaveYearStartMonth || [...weekend].sort().join() !== [...setup.organization.weekendDays].sort().join()
  const save = async () => {
    setSaving(true)
    try {
      await api.patch('/company/settings', {
        leaveYearStartMonth: month,
        weekendDays: weekend,
      })
      toast.success('Saved')
      onSaved()
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not save.'))
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="leave-month">Leave year starts</Label>
          <NativeSelect id="leave-month" value={String(month)} onChange={(e) => setMonth(Number(e.target.value))}>
            {MONTHS.map((m, i) => (
              <NativeSelectOption key={m} value={String(i + 1)}>
                1 {m}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <p className="text-xs text-muted-foreground">Balances reset and carry forward on this day each year.</p>
        </div>
        <div className="space-y-1.5">
          <Label>Weekend</Label>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Weekend days">
            {WEEKDAYS.map((d) => {
              const on = weekend.includes(d.n)
              return (
                <button
                  key={d.n}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setWeekend((w) => (on ? w.filter((x) => x !== d.n) : [...w, d.n]))}
                  className={cn(
                    'h-9 min-w-11 rounded-lg border px-2 text-sm font-semibold',
                    on ? 'border-transparent bg-brand-soft text-brand-text' : 'border-edge bg-card text-muted-foreground hover:bg-muted',
                  )}
                >
                  {d.short}
                </button>
              )
            })}
          </div>
          <p className="text-xs text-muted-foreground">Weekend days don’t count as leave.</p>
        </div>
      </div>
      <Button onClick={save} disabled={saving || !changed}>
        {saving ? 'Saving…' : 'Save'}
      </Button>
      <div className="panel space-y-2 p-4">
        <p className="text-sm font-semibold">{setup.hasHrPerson ? 'You have an HR person' : 'Who runs people operations?'}</p>
        <p className="text-sm text-muted-foreground">
          The HR role can add employees, send joining links and manage leave and policies — without workspace settings or billing.{' '}
          {setup.hasHrPerson ? 'Change roles any time in Settings → People & roles.' : 'Give someone the HR role in Settings → People & roles, or invite them with it.'}
        </p>
        <Button size="sm" variant="outline" render={<Link to="/app/settings/roles" />} nativeButton={false}>
          Open People & roles
        </Button>
      </div>
    </div>
  )
}
