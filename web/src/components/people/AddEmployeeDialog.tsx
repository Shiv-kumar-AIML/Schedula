import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Check, Copy, X } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { addMonths, copyText, formatDay, todayDay } from '@/lib/employees'
import { apiErrorMessage, cn } from '@/lib/utils'
import { useAuth } from '@/contexts/AuthContext'
import { ROLE_LABELS, type OrganizationRole } from '@/types/auth'
import { EMPLOYMENT_LABELS, type Department, type Employee, type EmploymentType, type WorkLocation } from '@/types/employee'
import type { TeamSummary as Team } from '@/types/team'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import FormField from '@/components/shared/FormField'
import { PersonAvatar } from '@/components/people/PersonRow'
import LazyOrb from '@/components/pimon/orb/LazyOrb'

interface Form {
  firstName: string
  lastName: string
  emailLocal: string
  employeeCode: string
  designation: string
  departmentId: string
  managerId: string
  locationId: string
  employmentType: EmploymentType
  joiningDate: string
  probationEndsOn: string
  teamIds: string[]
  role: OrganizationRole
}

type Errors = Partial<Record<keyof Form, string>>

const blank = (): Form => ({
  firstName: '',
  lastName: '',
  emailLocal: '',
  employeeCode: '',
  designation: '',
  departmentId: '',
  managerId: '',
  locationId: '',
  employmentType: 'FULL_TIME',
  joiningDate: todayDay(),
  probationEndsOn: '',
  teamIds: [],
  role: 'MEMBER',
})

function Field({ id, label, error, hint, children }: { id: string; label: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-xs text-destructive">
          {error}
        </p>
      ) : (
        hint && <p className="text-xs text-muted-foreground">{hint}</p>
      )}
    </div>
  )
}

function Section({ title }: { title: string }) {
  return <p className="col-span-full -mb-1 pt-1 text-2xs font-semibold text-muted-foreground">{title}</p>
}

/**
 * HR adds a new employee and gets their joining link (design B1). Mount it only while open. One form: person, job,
 * joining. The work email is typed before the company's fixed domain, so it can't be another
 * company's. The right column previews exactly what the new person will see.
 */
export default function AddEmployeeDialog({ open, onOpenChange, onAdded }: { open: boolean; onOpenChange: (open: boolean) => void; onAdded: () => void }) {
  const { me } = useAuth()
  const domain = me?.organization?.emailDomain ?? null
  const isOwner = me?.role === 'OWNER'
  const [form, setForm] = useState<Form>(blank)
  const [errors, setErrors] = useState<Errors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState<{ name: string; email: string; url: string; expiresAt: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [options, setOptions] = useState<{ departments: Department[]; locations: WorkLocation[]; people: Employee[]; teams: Team[] } | null>(null)

  // The parent mounts this dialog fresh each time it opens, so the form starts blank.
  useEffect(() => {
    if (!open) return
    let live = true
    Promise.all([
      api.get<{ departments: Department[] }>('/company/departments'),
      api.get<{ locations: WorkLocation[] }>('/company/locations'),
      api.get<{ employees: Employee[] }>('/employees', { params: { status: 'ACTIVE' } }),
      api.get<{ teams: Team[] }>('/teams'),
      api.get<{ code: string }>('/employees/next-code'),
    ])
      .then(([d, l, p, t, c]) => {
        if (!live) return
        setOptions({ departments: d.data.departments, locations: l.data.locations, people: p.data.employees, teams: t.data.teams })
        setForm((f) => ({ ...f, employeeCode: f.employeeCode || c.data.code, locationId: f.locationId || (l.data.locations.length === 1 ? l.data.locations[0]!.id : '') }))
      })
      .catch((err) => live && setFormError(apiErrorMessage(err, 'Could not load the form.')))
    return () => {
      live = false
    }
  }, [open])

  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((f) => ({ ...f, [key]: value }))
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }))
    setFormError(null)
  }

  // Departments shown as a path ("Engineering › Platform").
  const departmentLabel = useMemo(() => {
    const byId = new Map(options?.departments.map((d) => [d.id, d]))
    return (d: Department) => {
      const parts = [d.name]
      let parent = d.parentId ? byId.get(d.parentId) : undefined
      for (let i = 0; parent && i < 5; i += 1, parent = parent.parentId ? byId.get(parent.parentId) : undefined) parts.unshift(parent.name)
      return parts.join(' › ')
    }
  }, [options])

  const email = domain ? `${form.emailLocal.trim().toLowerCase()}@${domain}` : form.emailLocal.trim().toLowerCase()
  const manager = options?.people.find((p) => p.id === form.managerId)
  const department = options?.departments.find((d) => d.id === form.departmentId)
  const teams = options?.teams.filter((t) => form.teamIds.includes(t.id)) ?? []

  const validate = (): Errors => {
    const e: Errors = {}
    if (!form.firstName.trim()) e.firstName = 'Enter their first name.'
    const local = form.emailLocal.trim()
    if (!local) e.emailLocal = 'Enter their work email.'
    else if (domain ? !/^[^\s@]+$/.test(local) : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(local)) e.emailLocal = domain ? 'Only the part before @ — no spaces.' : 'Enter a valid email address.'
    if (form.employeeCode && !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(form.employeeCode.trim())) e.employeeCode = 'Use letters, numbers and - _ . /'
    if (!form.joiningDate) e.joiningDate = 'Pick the joining date.'
    if (form.probationEndsOn && form.joiningDate && form.probationEndsOn < form.joiningDate) e.probationEndsOn = 'Probation can’t end before they join.'
    return e
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const e = validate()
    setErrors(e)
    if (Object.values(e).some(Boolean)) return
    setSaving(true)
    try {
      const { data } = await api.post<{ employee: Employee; invitation: { expiresAt: string }; url: string }>('/employees', {
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        workEmail: email,
        employeeCode: form.employeeCode.trim() || null,
        designation: form.designation.trim() || null,
        departmentId: form.departmentId || null,
        managerId: form.managerId || null,
        locationId: form.locationId || null,
        employmentType: form.employmentType,
        joiningDate: form.joiningDate,
        probationEndsOn: form.probationEndsOn || null,
        teamIds: form.teamIds,
        role: form.role,
      })
      setDone({ name: data.employee.name, email: data.employee.workEmail, url: data.url, expiresAt: data.invitation.expiresAt })
      onAdded()
    } catch (err) {
      const message = apiErrorMessage(err, 'Could not add the employee.')
      const code = (err as { response?: { data?: { code?: string } } }).response?.data?.code
      if (code === 'EMAIL_TAKEN' || code === 'DOMAIN_MISMATCH') setErrors({ emailLocal: message })
      else if (code === 'CODE_TAKEN') setErrors({ employeeCode: message })
      else setFormError(message)
    } finally {
      setSaving(false)
    }
  }

  const copy = async () => {
    if (!done) return
    if (await copyText(done.url)) {
      setCopied(true)
      toast.success('Invite link copied')
    } else toast.error('Copy didn’t work — select the link and copy it.')
  }

  const roles: OrganizationRole[] = isOwner ? ['MEMBER', 'MANAGER', 'HR', 'ADMIN'] : ['MEMBER', 'MANAGER', 'HR']

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{done ? `${done.name} is added` : 'Add employee'}</DialogTitle>
        </DialogHeader>

        {done ? (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Send this invite link to <span className="font-medium text-foreground">{done.email}</span>. It only works for that address, once, until{' '}
              {formatDay(done.expiresAt.slice(0, 10), { day: 'numeric', month: 'short' })}. They’ll show as <span className="font-medium text-rose-text">Invited</span> in People until they join.
            </p>
            <div className="flex items-center gap-2 rounded-lg border border-edge bg-muted p-2">
              <code className="min-w-0 flex-1 truncate text-xs">{done.url}</code>
              <Button size="sm" onClick={copy}>
                {copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy link'}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">This link isn’t shown again. Lost it? Use “New link” on their row in People.</p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => { setDone(null); setForm(blank()) }}>
                Add another
              </Button>
              <Button onClick={() => onOpenChange(false)}>Done</Button>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} noValidate className="grid gap-5 md:grid-cols-[minmax(0,1fr)_220px]">
            <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
              <Section title="Person" />
              <FormField id="emp-first" label="First name" value={form.firstName} error={errors.firstName} autoFocus onChange={(e) => set('firstName', e.target.value)} />
              <FormField id="emp-last" label="Last name" value={form.lastName} onChange={(e) => set('lastName', e.target.value)} />
              <div className="col-span-full">
                <Field id="emp-email" label="Work email" error={errors.emailLocal} hint="Only this address can use the invite link.">
                  <div className={cn('flex items-center rounded-[9px] border border-input bg-card shadow-[var(--shadow-1)] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50', errors.emailLocal && 'border-destructive')}>
                    <Input
                      id="emp-email"
                      value={form.emailLocal}
                      aria-invalid={!!errors.emailLocal}
                      aria-describedby={errors.emailLocal ? 'emp-email-error' : undefined}
                      placeholder={domain ? 'firstname.lastname' : 'name@company.com'}
                      autoComplete="off"
                      className="border-0 bg-transparent shadow-none focus-visible:ring-0"
                      onChange={(e) => set('emailLocal', e.target.value.replace(domain ? /@.*$/ : /$^/, ''))}
                    />
                    {domain && <span className="shrink-0 pr-3 text-sm text-muted-foreground">@{domain}</span>}
                  </div>
                </Field>
              </div>

              <Section title="Job" />
              <FormField id="emp-code" label="Employee ID" value={form.employeeCode} error={errors.employeeCode} onChange={(e) => set('employeeCode', e.target.value)} />
              <FormField id="emp-designation" label="Designation" placeholder="e.g. Frontend Engineer" value={form.designation} onChange={(e) => set('designation', e.target.value)} />
              <Field id="emp-department" label="Department" hint={options && !options.departments.length ? 'No departments yet. Add them in Settings.' : undefined}>
                <NativeSelect id="emp-department" value={form.departmentId} onChange={(e) => set('departmentId', e.target.value)}>
                  <NativeSelectOption value="">No department</NativeSelectOption>
                  {options?.departments.map((d) => (
                    <NativeSelectOption key={d.id} value={d.id}>
                      {departmentLabel(d)}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field id="emp-manager" label="Reports to">
                <NativeSelect id="emp-manager" value={form.managerId} onChange={(e) => set('managerId', e.target.value)}>
                  <NativeSelectOption value="">No manager</NativeSelectOption>
                  {options?.people.map((p) => (
                    <NativeSelectOption key={p.id} value={p.id}>
                      {p.name}
                      {p.designation ? ` — ${p.designation}` : ''}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field id="emp-type" label="Employment type">
                <NativeSelect id="emp-type" value={form.employmentType} onChange={(e) => set('employmentType', e.target.value as EmploymentType)}>
                  {(Object.keys(EMPLOYMENT_LABELS) as EmploymentType[]).map((t) => (
                    <NativeSelectOption key={t} value={t}>
                      {EMPLOYMENT_LABELS[t]}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field id="emp-location" label="Office">
                <NativeSelect id="emp-location" value={form.locationId} onChange={(e) => set('locationId', e.target.value)}>
                  <NativeSelectOption value="">Not set</NativeSelectOption>
                  {options?.locations.map((l) => (
                    <NativeSelectOption key={l.id} value={l.id}>
                      {l.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>

              <Section title="Joining" />
              <FormField id="emp-joining" label="Joining date" type="date" value={form.joiningDate} error={errors.joiningDate} onChange={(e) => set('joiningDate', e.target.value)} />
              <Field id="emp-probation" label="Probation ends" error={errors.probationEndsOn}>
                <div className="flex gap-2">
                  <Input id="emp-probation" type="date" className="px-2" value={form.probationEndsOn} aria-invalid={!!errors.probationEndsOn} onChange={(e) => set('probationEndsOn', e.target.value)} />
                  {form.joiningDate && (
                    <Button type="button" variant="outline" className="h-11 shrink-0 px-2.5" onClick={() => set('probationEndsOn', addMonths(form.joiningDate, 3))}>
                      3 months
                    </Button>
                  )}
                </div>
              </Field>
              <div className="col-span-full space-y-1.5">
                <Label>Add to teams</Label>
                {options && options.teams.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No teams yet. They can join teams after they arrive.</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Teams">
                    {options?.teams.map((t) => {
                      const on = form.teamIds.includes(t.id)
                      return (
                        <button
                          key={t.id}
                          type="button"
                          aria-pressed={on}
                          disabled={!on && form.teamIds.length >= 10}
                          onClick={() => set('teamIds', on ? form.teamIds.filter((id) => id !== t.id) : [...form.teamIds, t.id])}
                          className={cn(
                            'inline-flex min-h-9 items-center gap-1 rounded-lg border px-3 text-sm font-medium transition-colors',
                            on ? 'border-transparent bg-brand-soft text-brand-text' : 'border-edge bg-card hover:bg-muted',
                          )}
                        >
                          {t.name}
                          {on && <X className="size-3.5" />}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
              <div className="col-span-full space-y-1.5">
                <Label>Role in Skedula</Label>
                <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Role in Skedula">
                  {roles.map((r) => (
                    <button
                      key={r}
                      type="button"
                      role="radio"
                      aria-checked={form.role === r}
                      onClick={() => set('role', r)}
                      className={cn('min-h-9 rounded-lg border px-3 text-sm font-medium', form.role === r ? 'border-transparent bg-brand-soft text-brand-text' : 'border-edge bg-card hover:bg-muted')}
                    >
                      {ROLE_LABELS[r]}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* What the new person will see on their joining link. */}
            <aside className="space-y-2">
              <p className="text-sm font-medium">What they’ll see</p>
              <div className="tile-4 bento space-y-1.5 p-4">
                <LazyOrb mood="idle" className="size-14" />
                <p className="font-semibold">Welcome to {me?.organization?.name}{form.firstName.trim() ? `, ${form.firstName.trim()}` : ''}</p>
                <p className="text-xs text-muted-foreground">
                  {[form.designation.trim(), department?.name].filter(Boolean).join(' · ') || 'Their role'}
                  <br />
                  {manager ? (
                    <span className="inline-flex items-center gap-1">
                      Reports to <PersonAvatar person={manager} className="size-4" /> {manager.name}
                    </span>
                  ) : (
                    'No manager set'
                  )}
                  <br />
                  {form.joiningDate ? `Starts ${formatDay(form.joiningDate)}` : ''}
                </p>
                {teams.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {teams.map((t) => (
                      <span key={t.id} className="rounded-md bg-brand-soft px-2 py-0.5 text-2xs font-semibold text-brand-text">
                        {t.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <p className="text-xs text-muted-foreground">The link works for 14 days. You can make a new one or cancel it from People.</p>
            </aside>

            {/* Always in sight: this form is longer than most screens. */}
            <div className="sticky -bottom-5 z-20 col-span-full -mx-5 -mb-5 flex flex-wrap items-center justify-between gap-3 border-t border-edge bg-popover px-5 py-4">
              {formError ? <p className="text-sm font-medium text-destructive">{formError}</p> : <span className="text-xs text-muted-foreground">{form.emailLocal ? `Link for ${email}` : ''}</span>}
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={saving || !options}>
                  {saving ? 'Adding…' : 'Add and get invite link'}
                </Button>
              </div>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
