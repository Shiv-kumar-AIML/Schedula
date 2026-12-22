import { useEffect, useState, type FormEvent } from 'react'
import { MessageSquareWarning } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { formatDay } from '@/lib/employees'
import { apiErrorMessage } from '@/lib/utils'
import { useAuth } from '@/contexts/AuthContext'
import { EMPLOYMENT_LABELS, type Employee, type MyEmployee } from '@/types/employee'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import FormField from '@/components/shared/FormField'
import { PersonAvatar } from '@/components/people/PersonRow'
import JoiningDateCard from '@/components/people/JoiningDateCard'
import PersonalDetailsForm from '@/components/people/PersonalDetailsForm'
import SectionTitle from './SectionTitle'

/** Your name (how colleagues see you). The work email comes from sign-in and can't change. */
function NameCard() {
  const { me, refreshMe } = useAuth()
  const [first, setFirst] = useState(me?.user.firstName ?? '')
  const [last, setLast] = useState(me?.user.lastName ?? '')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  if (!me) return null
  const name = [me.user.firstName, me.user.lastName].filter(Boolean).join(' ') || me.user.email
  const dirty = first.trim() !== me.user.firstName || last.trim() !== (me.user.lastName ?? '')

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!first.trim()) return setError('Enter your first name.')
    setSaving(true)
    try {
      await api.patch('/profile', {
        firstName: first.trim(),
        lastName: last.trim(),
      })
      await refreshMe()
      toast.success('Name saved')
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not save your name.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={save} noValidate className="bento space-y-4 p-5">
      <div className="flex items-center gap-3">
        <PersonAvatar person={{ name, avatarUrl: me.user.avatarUrl }} className="size-14" />
        <div className="min-w-0">
          <p className="truncate font-semibold">{name}</p>
          <p className="truncate text-sm text-muted-foreground">{me.user.email} · your sign-in, can’t be changed</p>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField
          id="me-first"
          label="First name"
          autoComplete="given-name"
          maxLength={80}
          value={first}
          error={error}
          onChange={(e) => {
            setFirst(e.target.value)
            setError('')
          }}
        />
        <FormField id="me-last" label="Last name" autoComplete="family-name" maxLength={80} value={last} onChange={(e) => setLast(e.target.value)} />
      </div>
      {dirty && (
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setFirst(me.user.firstName)
              setLast(me.user.lastName ?? '')
              setError('')
            }}
          >
            Discard
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? 'Saving…' : 'Save name'}
          </Button>
        </div>
      )}
    </form>
  )
}

/** HR's facts about your job: read-only here, with a way to tell HR when one is wrong. */
function JobCard({ data, onSaved }: { data: MyEmployee; onSaved: (employee: Employee) => void }) {
  const { me } = useAuth()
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
      toast.success('Sent to HR.')
      setReporting(false)
      setNote('')
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not send it.'))
    } finally {
      setSending(false)
    }
  }
  const facts: [string, string | null][] = [
    ['Designation', e.designation],
    ['Employee ID', e.employeeCode],
    ['Department', e.department?.name ?? null],
    ['Reports to', e.manager?.name ?? null],
    ['Office', e.location?.name ?? null],
    ['Employment', EMPLOYMENT_LABELS[e.employmentType]],
    ['Joined', e.joiningDate && e.joiningDateConfirmed ? formatDay(e.joiningDate) : 'not confirmed yet'],
  ]
  return (
    <section className="bento h-fit p-5" aria-label="Your job">
      <p className="text-xs font-bold tracking-wide text-muted-foreground uppercase">Your job · from HR</p>
      <dl className="mt-3 space-y-1.5 text-sm">
        {facts.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 truncate text-right font-medium">{value ?? '—'}</dd>
          </div>
        ))}
      </dl>
      {!e.joiningDateConfirmed && <JoiningDateCard company={me?.organization?.name ?? 'the company'} className="mt-4 rounded-xl border border-edge p-3" onSaved={onSaved} />}
      {reporting ? (
        <div className="mt-4 space-y-2">
          <label htmlFor="settings-report" className="text-sm font-medium">
            What’s wrong?
          </label>
          <Textarea
            id="settings-report"
            rows={3}
            maxLength={1000}
            value={note}
            aria-invalid={!!error}
            onChange={(ev) => {
              setNote(ev.target.value)
              setError('')
            }}
          />
          {error && <p className="text-xs text-destructive">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setReporting(false)}>
              Cancel
            </Button>
            <Button size="sm" onClick={send} disabled={sending}>
              {sending ? 'Sending…' : 'Send to HR'}
            </Button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setReporting(true)} className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-brand-text hover:underline">
          <MessageSquareWarning className="size-4" /> Something wrong? Tell HR
        </button>
      )}
    </section>
  )
}

export default function ProfileSection() {
  const [data, setData] = useState<MyEmployee | null>(null)
  const [missing, setMissing] = useState(false)

  useEffect(() => {
    let live = true
    api.get<MyEmployee>('/employees/me').then(
      (r) => live && setData(r.data),
      () => live && setMissing(true),
    )
    return () => {
      live = false
    }
  }, [])

  return (
    <div>
      <SectionTitle title="Profile">How colleagues see you, and the details only you and HR can see.</SectionTitle>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <div className="min-w-0 space-y-4">
          <NameCard />
          {data ? (
            <section className="bento p-5" aria-label="About you">
              <h3 className="font-semibold">About you</h3>
              <p className="mb-4 text-sm text-muted-foreground">Only you and HR can see these.</p>
              <PersonalDetailsForm
                full
                personal={data.personal}
                onSaved={(personal) => {
                  setData((d) => (d ? { ...d, personal } : d))
                  toast.success('Saved')
                }}
                actions={({ saving, dirty, reset }) =>
                  dirty && (
                    <div className="flex justify-end gap-2 border-t border-edge pt-4">
                      <Button type="button" variant="outline" onClick={reset}>
                        Discard
                      </Button>
                      <Button type="submit" disabled={saving}>
                        {saving ? 'Saving…' : 'Save'}
                      </Button>
                    </div>
                  )
                }
              />
            </section>
          ) : missing ? (
            <p className="panel p-4 text-sm text-muted-foreground">Your company record isn’t set up yet, so there are no personal details to keep here.</p>
          ) : (
            <Skeleton className="h-80" />
          )}
        </div>
        {data && <JobCard data={data} onSaved={(employee) => setData((d) => (d ? { ...d, employee } : d))} />}
      </div>
    </div>
  )
}
