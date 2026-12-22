import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Check, MessageSquareWarning } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { formatDay } from '@/lib/employees'
import { apiErrorMessage, cn } from '@/lib/utils'
import { useAuth } from '@/contexts/AuthContext'
import { EMPLOYMENT_LABELS, type EmployeePersonal, type MyEmployee } from '@/types/employee'
import type { MyCalendar } from '@/types/calendar'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import FormField from '@/components/shared/FormField'
import Wordmark from '@/components/shared/Wordmark'
import ThemeToggle from '@/components/shared/ThemeToggle'
import WorkingHoursCard from '@/components/calendar/WorkingHoursCard'
import LazyOrb from '@/components/pimon/orb/LazyOrb'

type Step = 0 | 1 | 2
const STEPS = ['Your job', 'About you', 'Working hours']

const PHONE = /^\+?[0-9 ()-]{7,20}$/
const phoneError = (v: string) => (!v.trim() ? undefined : !PHONE.test(v.trim()) || v.replace(/\D/g, '').length < 10 ? 'Enter a full phone number with at least 10 digits.' : undefined)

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
function JobStep({ data, onNext }: { data: MyEmployee; onNext: () => void }) {
  const e = data.employee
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
        <Fact label="Joining date">{e.joiningDate ? formatDay(e.joiningDate) : '—'}</Fact>
        {e.probationEndsOn && <Fact label="Probation until">{formatDay(e.probationEndsOn)}</Fact>}
      </div>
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

type PersonalForm = Record<'phone' | 'personalEmail' | 'dateOfBirth' | 'pronouns' | 'emergencyContactName' | 'emergencyContactRelation' | 'emergencyContactPhone', string>

const fromPersonal = (p: EmployeePersonal | null): PersonalForm => ({
  phone: p?.phone ?? '',
  personalEmail: p?.personalEmail ?? '',
  dateOfBirth: p?.dateOfBirth ?? '',
  pronouns: p?.pronouns ?? '',
  emergencyContactName: p?.emergencyContactName ?? '',
  emergencyContactRelation: p?.emergencyContactRelation ?? '',
  emergencyContactPhone: p?.emergencyContactPhone ?? '',
})

/** Step 2: the employee's own details. Only the emergency contact is asked for strongly. */
function AboutStep({ personal, onSaved, onBack, onSkip }: { personal: EmployeePersonal | null; onSaved: (p: EmployeePersonal) => void; onBack: () => void; onSkip: () => void }) {
  const [form, setForm] = useState<PersonalForm>(() => fromPersonal(personal))
  const [errors, setErrors] = useState<Partial<PersonalForm>>({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const set = (key: keyof PersonalForm, value: string) => {
    setForm((f) => ({ ...f, [key]: value }))
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }))
    setFormError('')
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const e: Partial<PersonalForm> = {
      phone: phoneError(form.phone),
      emergencyContactPhone: phoneError(form.emergencyContactPhone),
      personalEmail: form.personalEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.personalEmail.trim()) ? 'Enter a valid email.' : undefined,
      dateOfBirth: form.dateOfBirth && form.dateOfBirth >= new Date().toISOString().slice(0, 10) ? 'Your date of birth must be in the past.' : undefined,
    }
    if (form.emergencyContactName.trim() && !form.emergencyContactPhone.trim()) e.emergencyContactPhone = 'Add their phone number too.'
    setErrors(e)
    if (Object.values(e).some(Boolean)) return
    setSaving(true)
    const blankToNull = (v: string) => v.trim() || null
    try {
      const { data } = await api.put<{ personal: EmployeePersonal }>('/employees/me/personal', {
        phone: blankToNull(form.phone),
        personalEmail: blankToNull(form.personalEmail),
        dateOfBirth: blankToNull(form.dateOfBirth),
        pronouns: blankToNull(form.pronouns),
        emergencyContactName: blankToNull(form.emergencyContactName),
        emergencyContactRelation: blankToNull(form.emergencyContactRelation),
        emergencyContactPhone: blankToNull(form.emergencyContactPhone),
      })
      onSaved(data.personal)
    } catch (err) {
      setFormError(apiErrorMessage(err, 'Could not save your details.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <div>
        <h1 className="font-heading text-2xl">About you</h1>
        <p className="text-sm text-muted-foreground">Only you and HR can see these. You can change them any time.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField id="me-phone" label="Phone" type="tel" autoComplete="tel" value={form.phone} error={errors.phone} onChange={(e) => set('phone', e.target.value)} />
        <FormField id="me-email" label="Personal email (optional)" type="email" value={form.personalEmail} error={errors.personalEmail} onChange={(e) => set('personalEmail', e.target.value)} />
        <FormField id="me-dob" label="Date of birth (optional)" type="date" value={form.dateOfBirth} error={errors.dateOfBirth} onChange={(e) => set('dateOfBirth', e.target.value)} />
        <FormField id="me-pronouns" label="Pronouns (optional)" placeholder="e.g. she/her" value={form.pronouns} onChange={(e) => set('pronouns', e.target.value)} />
        <p className="col-span-full pt-2 text-[11px] font-bold tracking-wide text-muted-foreground uppercase">Emergency contact</p>
        <FormField id="me-ec-name" label="Name" value={form.emergencyContactName} onChange={(e) => set('emergencyContactName', e.target.value)} />
        <FormField id="me-ec-relation" label="Relation" placeholder="e.g. Father" value={form.emergencyContactRelation} onChange={(e) => set('emergencyContactRelation', e.target.value)} />
        <div className="col-span-full">
          <FormField id="me-ec-phone" label="Their phone" type="tel" value={form.emergencyContactPhone} error={errors.emergencyContactPhone} onChange={(e) => set('emergencyContactPhone', e.target.value)} />
        </div>
      </div>
      <div className="flex items-start gap-3">
        <LazyOrb mood="idle" className="size-12 shrink-0" />
        <p className="panel px-3 py-2 text-sm">Your emergency contact is only used if something happens at work. Everything else is optional.</p>
      </div>
      {formError && <p className="text-sm font-medium text-destructive">{formError}</p>}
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
    </form>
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
            <JobStep data={data} onNext={() => setStep(1)} />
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
