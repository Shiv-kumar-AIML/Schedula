import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Check, MessageSquareWarning } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { formatDay, todayDay } from '@/lib/employees'
import JoiningDateCard from '@/components/people/JoiningDateCard'
import { apiErrorMessage, cn } from '@/lib/utils'
import { useAuth } from '@/contexts/AuthContext'
import { EMPLOYMENT_LABELS, type Department, type Employee, type EmployeePersonal, type EmploymentType, type MyEmployee, type WorkLocation } from '@/types/employee'
import type { TeamSummary } from '@/types/team'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import type { MyCalendar } from '@/types/calendar'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import FormField from '@/components/shared/FormField'
import Wordmark from '@/components/shared/Wordmark'
import ThemeToggle from '@/components/shared/ThemeToggle'
import WorkingHoursCard from '@/components/calendar/WorkingHoursCard'
import LazyOrb from '@/components/pimon/orb/LazyOrb'
import PersonalDetailsForm from '@/components/people/PersonalDetailsForm'

type Step = 0 | 1 | 2
const STEPS = ['Your job', 'About you', 'Working hours']


function Stepper({ step }: { step: Step }) {
  return (
    <ol className="mx-auto mb-8 flex max-w-xl items-center gap-3 text-sm font-semibold" aria-label="Setup steps">
      {STEPS.map((label, i) => [
        i > 0 && <li key={`${label}-line`} aria-hidden className={cn('h-px min-w-4 flex-1', i <= step ? 'bg-mint' : 'bg-edge')} />,
        <li key={label} className="flex shrink-0 items-center gap-2" aria-current={i === step ? 'step' : undefined}>
          <span
            className={cn(
              'flex size-6 shrink-0 items-center justify-center rounded-full border text-[11px]',
              i < step ? 'border-transparent bg-mint text-white' : i === step ? 'bg-brand-gradient border-transparent text-white' : 'border-edge bg-card text-muted-foreground',
            )}
          >
            {i < step ? <Check className="size-3.5" /> : i + 1}
          </span>
          <span className={cn('hidden whitespace-nowrap sm:inline', i === step ? 'text-foreground' : 'text-muted-foreground')}>{label}</span>
        </li>,
      ])}
    </ol>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-edge/60 py-2 text-sm last:border-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium">{children}</span>
    </div>
  )
}

/** Step 1: what HR filled in, read-only. "Something wrong?" sends HR a note. */
function JobStep({ data, onNext, onSaved }: { data: MyEmployee; onNext: () => void; onSaved: (employee: Employee) => void }) {
  const e = data.employee
  const { me } = useAuth()
  const [reporting, setReporting] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const send = async () => {
    if (!note.trim()) return setError('Tell HR what needs fixing.')
    setSending(true)
    try {
      await api.post('/employees/me/report', { message: note.trim() })
      toast.success('Sent to HR. They’ll fix it and you’ll see it here.')
      setReporting(false)
      setNote('')
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not send it.'))
    } finally {
      setSending(false)
    }
  }
  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-heading text-2xl">Your job</h1>
        <p className="text-sm text-muted-foreground">What {e.manager ? 'HR' : 'your company'} set up for you. Only HR can change these.</p>
      </div>
      <div>
        <Fact label="Designation">{e.designation ?? '—'}</Fact>
        <Fact label="Employee ID">{e.employeeCode ?? '—'}</Fact>
        <Fact label="Department">{e.department?.name ?? '—'}</Fact>
        <Fact label="Reports to">{e.manager?.name ?? '—'}</Fact>
        <Fact label="Office">{e.location?.name ?? '—'}</Fact>
        <Fact label="Employment">{EMPLOYMENT_LABELS[e.employmentType]}</Fact>
        {e.joiningDateConfirmed && <Fact label="Joining date">{e.joiningDate ? formatDay(e.joiningDate) : '—'}</Fact>}
        {e.probationEndsOn && <Fact label="Probation until">{formatDay(e.probationEndsOn)}</Fact>}
      </div>
      {!e.joiningDateConfirmed && <JoiningDateCard company={me?.organization?.name ?? 'the company'} className="panel p-4" onSaved={onSaved} />}
      {reporting ? (
        <div className="space-y-2">
          <label htmlFor="report-note" className="text-sm font-medium">
            What’s wrong?
          </label>
          <Textarea id="report-note" value={note} rows={3} aria-invalid={!!error} placeholder="e.g. My designation should be Senior Frontend Engineer" onChange={(ev) => (setNote(ev.target.value), setError(''))} />
          {error && <p className="text-xs text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setReporting(false)}>
              Cancel
            </Button>
            <Button onClick={send} disabled={sending}>
              {sending ? 'Sending…' : 'Send to HR'}
            </Button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setReporting(true)} className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-text hover:underline">
          <MessageSquareWarning className="size-4" /> Something wrong? Tell HR
        </button>
      )}
      <div className="flex justify-end">
        <Button size="lg" onClick={onNext}>
          Looks right
        </Button>
      </div>
    </div>
  )
}

interface JobOptions {
  departments: Department[]
  locations: WorkLocation[]
  people: Employee[]
  teams: TeamSummary[]
}

/**
 * Step 1 for someone who joined through a company join link (D37): they fill in their own job
 * details and pick their teams. HR reviews them later in People.
 */
function JobFormStep({ data, onSaved }: { data: MyEmployee; onSaved: (employee: Employee) => void }) {
  const e = data.employee
  const [code, setCode] = useState(e.employeeCode ?? '')
  const [designation, setDesignation] = useState(e.designation ?? '')
  const [departmentId, setDepartmentId] = useState(e.department?.id ?? '')
  const [managerId, setManagerId] = useState(e.manager?.id ?? '')
  const [locationId, setLocationId] = useState(e.location?.id ?? '')
  const [employmentType, setEmploymentType] = useState<EmploymentType>(e.employmentType)
  // Only the day they arrived in Skedula until confirmed: ask, don't prefill (D41).
  const [joiningDate, setJoiningDate] = useState(e.joiningDateConfirmed ? (e.joiningDate ?? '') : '')
  const [teamIds, setTeamIds] = useState<string[]>([])
  const [errors, setErrors] = useState<{ code?: string; designation?: string; managerId?: string; joiningDate?: string }>({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [options, setOptions] = useState<JobOptions | null>(null)

  useEffect(() => {
    let live = true
    Promise.all([
      api.get<{ departments: Department[] }>('/company/departments'),
      api.get<{ locations: WorkLocation[] }>('/company/locations'),
      api.get<{ employees: Employee[] }>('/employees', { params: { status: 'ACTIVE' } }),
      api.get<{ teams: TeamSummary[] }>('/teams'),
    ])
      .then(([d, l, p, t]) => {
        if (!live) return
        setOptions({ departments: d.data.departments, locations: l.data.locations, people: p.data.employees.filter((x) => x.id !== e.id), teams: t.data.teams })
        setTeamIds(t.data.teams.filter((team) => team.myRole).map((team) => team.id))
      })
      .catch((err) => live && setFormError(apiErrorMessage(err, 'Could not load the form.')))
    return () => {
      live = false
    }
  }, [e.id])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const errs: typeof errors = {}
    if (code && !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(code.trim())) errs.code = 'Use letters, numbers and - _ . /'
    if (!designation.trim()) errs.designation = 'What’s your role? e.g. Backend Engineer'
    if (!joiningDate) errs.joiningDate = 'Your real first day at the company — even years ago.'
    else if (joiningDate > todayDay()) errs.joiningDate = 'That’s in the future.'
    setErrors(errs)
    if (Object.values(errs).some(Boolean)) return
    setSaving(true)
    try {
      const { data: res } = await api.put<{ employee: Employee }>('/employees/me/job', {
        employeeCode: code.trim() || null,
        designation: designation.trim(),
        departmentId: departmentId || null,
        managerId: managerId || null,
        locationId: locationId || null,
        employmentType,
        ...(joiningDate ? { joiningDate } : {}),
        teamIds,
      })
      onSaved(res.employee)
    } catch (err) {
      const message = apiErrorMessage(err, 'Could not save your details.')
      const errCode = (err as { response?: { data?: { code?: string } } }).response?.data?.code
      if (errCode === 'CODE_TAKEN') setErrors({ code: message })
      else if (errCode === 'MANAGER_LOOP') setErrors({ managerId: message })
      else setFormError(message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <div>
        <h1 className="font-heading text-2xl">Your job</h1>
        <p className="text-sm text-muted-foreground">Tell us your role and team. HR will check these once.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField id="job-code" label="Employee ID (if you have one)" value={code} error={errors.code} onChange={(ev) => (setCode(ev.target.value), setErrors((x) => ({ ...x, code: undefined })))} />
        <FormField id="job-designation" label="Designation" placeholder="e.g. Backend Engineer" value={designation} error={errors.designation} onChange={(ev) => (setDesignation(ev.target.value), setErrors((x) => ({ ...x, designation: undefined })))} />
        <div className="space-y-1.5">
          <Label htmlFor="job-department">Department</Label>
          <NativeSelect id="job-department" value={departmentId} onChange={(ev) => setDepartmentId(ev.target.value)}>
            <NativeSelectOption value="">Not sure</NativeSelectOption>
            {options?.departments.map((d) => (
              <NativeSelectOption key={d.id} value={d.id}>
                {d.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="job-manager">Your manager</Label>
          <NativeSelect id="job-manager" value={managerId} aria-invalid={!!errors.managerId} onChange={(ev) => (setManagerId(ev.target.value), setErrors((x) => ({ ...x, managerId: undefined })))}>
            <NativeSelectOption value="">Not sure</NativeSelectOption>
            {options?.people.map((p) => (
              <NativeSelectOption key={p.id} value={p.id}>
                {p.name}
                {p.designation ? ` — ${p.designation}` : ''}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {errors.managerId && <p className="text-xs text-destructive">{errors.managerId}</p>}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="job-office">Office</Label>
          <NativeSelect id="job-office" value={locationId} onChange={(ev) => setLocationId(ev.target.value)}>
            <NativeSelectOption value="">Not set</NativeSelectOption>
            {options?.locations.map((l) => (
              <NativeSelectOption key={l.id} value={l.id}>
                {l.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="job-type">Employment</Label>
          <NativeSelect id="job-type" value={employmentType} onChange={(ev) => setEmploymentType(ev.target.value as EmploymentType)}>
            {(Object.keys(EMPLOYMENT_LABELS) as EmploymentType[]).map((t) => (
              <NativeSelectOption key={t} value={t}>
                {EMPLOYMENT_LABELS[t]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1">
          <FormField
            id="job-joining"
            label="When did you start here?"
            type="date"
            max={todayDay()}
            value={joiningDate}
            error={errors.joiningDate}
            onChange={(ev) => (setJoiningDate(ev.target.value), setErrors((x) => ({ ...x, joiningDate: undefined })))}
          />
          {!errors.joiningDate && <p className="text-xs text-muted-foreground">Your real first day, not today. Used for leave and your work anniversary.</p>}
        </div>
      </div>
      <div className="space-y-1.5">
        <Label>Your teams</Label>
        {options && options.teams.length === 0 ? (
          <p className="text-sm text-muted-foreground">No teams yet. You can join one later from Teams.</p>
        ) : (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Teams">
            {options?.teams.map((t) => {
              const on = teamIds.includes(t.id)
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={on}
                  disabled={!on && teamIds.length >= 5}
                  onClick={() => setTeamIds((ids) => (on ? ids.filter((x) => x !== t.id) : [...ids, t.id]))}
                  className={cn('min-h-9 rounded-lg border px-3 text-sm font-medium', on ? 'border-transparent bg-brand-soft text-brand-text' : 'border-edge bg-card hover:bg-muted')}
                >
                  {on && <Check className="mr-1 inline size-3.5" />}
                  {t.name}
                </button>
              )
            })}
          </div>
        )}
      </div>
      {formError && <p className="text-sm font-medium text-destructive">{formError}</p>}
      <div className="flex justify-end">
        <Button type="submit" size="lg" disabled={saving || !options}>
          {saving ? 'Saving…' : 'Continue'}
        </Button>
      </div>
    </form>
  )
}

/** Step 2: the employee's own details. Only the emergency contact is asked for strongly. */
function AboutStep({ personal, onSaved, onBack, onSkip }: { personal: EmployeePersonal | null; onSaved: (p: EmployeePersonal) => void; onBack: () => void; onSkip: () => void }) {
  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-heading text-2xl">About you</h1>
        <p className="text-sm text-muted-foreground">Only you and HR can see these. You can change them any time in Settings.</p>
      </div>
      <PersonalDetailsForm
        personal={personal}
        onSaved={onSaved}
        note={
          <div className="flex items-start gap-3">
            <LazyOrb mood="idle" className="size-12 shrink-0" />
            <p className="panel px-3 py-2 text-sm">Your emergency contact is only used if something happens at work. Everything else is optional.</p>
          </div>
        }
        actions={({ saving }) => (
          <div className="flex flex-wrap justify-between gap-2">
            <Button type="button" variant="outline" onClick={onBack}>
              Back
            </Button>
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={onSkip}>
                Skip for now
              </Button>
              <Button type="submit" size="lg" disabled={saving}>
                {saving ? 'Saving…' : 'Continue'}
              </Button>
            </div>
          </div>
        )}
      />
    </div>
  )
}

/** Step 3: working hours (Pimon schedules inside them) and the calendar connection. */
function HoursStep({ onBack, onDone }: { onBack: () => void; onDone: () => void }) {
  const { me } = useAuth()
  const [calendar, setCalendar] = useState<MyCalendar | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    api
      .get<MyCalendar>('/calendar/me')
      .then((r) => setCalendar(r.data))
      .catch((err) => setError(apiErrorMessage(err, 'Could not load your working hours.')))
  }, [])
  const connected = me?.connectedAccounts.some((a) => a.calendarConnected)
  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-heading text-2xl">Working hours</h1>
        <p className="text-sm text-muted-foreground">Pimon only suggests meetings inside these, in your timezone.</p>
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : !calendar ? <Skeleton className="h-64" /> : <WorkingHoursCard bare data={calendar} submitLabel="Save and finish" onSaved={onDone} />}
      <div className="panel flex items-center justify-between gap-3 p-3 text-sm">
        <span>{connected ? 'Your calendar is connected, so colleagues and Pimon see when you’re busy.' : 'Connect your calendar so Pimon knows when you’re busy.'}</span>
        {!connected && (
          <Button size="sm" variant="outline" render={<Link to="/app/calendar" />} nativeButton={false}>
            Connect later
          </Button>
        )}
      </div>
      <div className="flex justify-between">
        <Button variant="outline" onClick={onBack}>
          Back
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Skip for now
        </Button>
      </div>
    </div>
  )
}

/**
 * The three welcome steps right after joining (design C2). Focused, no sidebar, every step
 * skippable — the first-week checklist on Home brings them back.
 */
export default function Welcome() {
  const { me } = useAuth()
  const navigate = useNavigate()
  const [step, setStep] = useState<Step>(0)
  const [data, setData] = useState<MyEmployee | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api
      .get<MyEmployee>('/employees/me')
      .then((r) => setData(r.data))
      .catch((err) => setError(apiErrorMessage(err, 'Could not load your profile.')))
  }, [])

  const finish = () => navigate('/app', { replace: true })

  return (
    <div className="min-h-dvh px-4 py-6 sm:py-10">
      <header className="mx-auto mb-8 flex max-w-3xl items-center justify-between">
        <Wordmark small to="/app" />
        <div className="flex items-center gap-2">
          <span className="hidden text-sm text-muted-foreground sm:inline">{me?.organization?.name}</span>
          <ThemeToggle />
          <Button variant="ghost" size="sm" onClick={finish}>
            Finish later
          </Button>
        </div>
      </header>
      <main className="mx-auto max-w-3xl">
        <p className="mb-2 text-center text-sm text-muted-foreground">Welcome to {me?.organization?.name}, {me?.user.firstName}. Three quick steps.</p>
        <Stepper step={step} />
        <div className="panel mx-auto max-w-xl p-5 sm:p-7">
          {error ? (
            <div className="space-y-3">
              <p className="text-sm text-destructive">{error}</p>
              <Button onClick={finish}>Go to Skedula</Button>
            </div>
          ) : !data ? (
            <div className="space-y-3">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-10" />)}</div>
          ) : step === 0 ? (
            data.canEditJob ? (
              <JobFormStep
                data={data}
                onSaved={(employee) => {
                  setData({ ...data, employee })
                  setStep(1)
                }}
              />
            ) : (
              <JobStep data={data} onNext={() => setStep(1)} onSaved={(employee) => setData({ ...data, employee })} />
            )
          ) : step === 1 ? (
            <AboutStep
              personal={data.personal}
              onBack={() => setStep(0)}
              onSkip={() => setStep(2)}
              onSaved={(personal) => {
                setData({ ...data, personal })
                setStep(2)
              }}
            />
          ) : (
            <HoursStep onBack={() => setStep(1)} onDone={finish} />
          )}
        </div>
      </main>
    </div>
  )
}
