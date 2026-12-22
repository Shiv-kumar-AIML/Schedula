import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Archive, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { apiErrorMessage, cn } from '@/lib/utils'
import { ruleChips, type Holiday, type LeaveType, type LeaveTypeRules } from '@/types/leave'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import FormField from '@/components/shared/FormField'
import LeaveTypeDialog from '@/components/leave/LeaveTypeDialog'
import { PRESETS } from '@/lib/leavePresets'
import SectionTitle from './SectionTitle'

const dayLabel = (d: string) => new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`))

function LeaveTypes() {
  const [types, setTypes] = useState<LeaveType[] | null>(null)
  const [dialog, setDialog] = useState<{ editing?: LeaveType; preset?: LeaveTypeRules } | null>(null)
  const [picking, setPicking] = useState(false)

  const reload = useCallback(() => {
    api.get<{ leaveTypes: LeaveType[] }>('/leave/types', { params: { all: 'true' } }).then(
      (r) => setTypes(r.data.leaveTypes),
      (err) => toast.error(apiErrorMessage(err, 'Could not load leave types.')),
    )
  }, [])
  useEffect(reload, [reload])

  const archive = async (t: LeaveType) => {
    try {
      await api.patch(`/leave/types/${encodeURIComponent(t.id)}`, { archived: !t.archived })
      toast.success(t.archived ? `${t.name} is back` : `${t.name} archived — past leave keeps it`)
      reload()
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not change it.'))
    }
  }

  const taken = new Set((types ?? []).map((t) => t.code))
  return (
    <section className="bento p-5" aria-labelledby="leave-types">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 id="leave-types" className="font-semibold">
          Leave types
        </h3>
        <Button size="sm" onClick={() => setPicking((p) => !p)} aria-expanded={picking}>
          <Plus /> Add leave type
        </Button>
      </div>
      {picking && (
        <div className="mb-4 rounded-xl border border-edge p-3">
          <p className="mb-2 text-sm text-muted-foreground">Start from a common one and change anything:</p>
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <Button key={p.label} size="sm" variant="outline" disabled={!!p.rules.code && taken.has(p.rules.code)} onClick={() => (setPicking(false), setDialog({ preset: p.rules }))}>
                {p.label}
              </Button>
            ))}
          </div>
        </div>
      )}
      {!types ? (
        <div className="space-y-2">{[0, 1].map((i) => <Skeleton key={i} className="h-16" />)}</div>
      ) : types.length === 0 ? (
        <p className="text-sm text-muted-foreground">No leave types yet. Add the ones your company gives — each with its own rules. People see their balances under Leave.</p>
      ) : (
        <ul className="divide-y divide-edge">
          {types.map((t) => (
            <li key={t.id} className={cn('flex items-start gap-3 py-3', t.archived && 'opacity-60')}>
              <span className="mt-1.5 size-2.5 shrink-0 rounded-full" style={{ background: t.color ?? 'var(--brand)' }} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {t.name} <span className="text-xs font-normal text-muted-foreground">{t.code}</span>
                  {t.archived && <span className="ml-2 text-xs text-muted-foreground">Archived</span>}
                </p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {ruleChips(t).map((c) => (
                    <span key={c} className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                      {c}
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex shrink-0 gap-1">
                {!t.archived && (
                  <Button size="icon-sm" variant="ghost" aria-label={`Edit ${t.name}`} onClick={() => setDialog({ editing: t })}>
                    <Pencil />
                  </Button>
                )}
                <Button size="icon-sm" variant="ghost" aria-label={t.archived ? `Restore ${t.name}` : `Archive ${t.name}`} onClick={() => void archive(t)}>
                  {t.archived ? <RotateCcw /> : <Archive />}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {dialog && <LeaveTypeDialog editing={dialog.editing} preset={dialog.preset} onOpenChange={(o) => !o && setDialog(null)} onSaved={(t) => (toast.success(`${t.name} saved`), reload())} />}
    </section>
  )
}

function Holidays() {
  const [year, setYear] = useState(() => new Date().getFullYear())
  const [list, setList] = useState<Holiday[] | null>(null)
  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const [optional, setOptional] = useState(false)
  const [errors, setErrors] = useState<{ name?: string; date?: string }>({})
  const [saving, setSaving] = useState(false)

  const reload = useCallback(() => {
    api.get<{ holidays: Holiday[] }>('/company/holidays', { params: { year } }).then(
      (r) => setList(r.data.holidays),
      (err) => toast.error(apiErrorMessage(err, 'Could not load holidays.')),
    )
  }, [year])
  useEffect(reload, [reload])

  const add = async (event: FormEvent) => {
    event.preventDefault()
    const e: typeof errors = {}
    if (name.trim().length < 2) e.name = 'Name the holiday.'
    if (!date) e.date = 'Pick the day.'
    setErrors(e)
    if (Object.values(e).some(Boolean)) return
    setSaving(true)
    try {
      await api.post('/company/holidays', { name: name.trim(), date, isOptional: optional })
      setName('')
      setDate('')
      setOptional(false)
      if (Number(date.slice(0, 4)) === year) reload()
      else setYear(Number(date.slice(0, 4)))
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not add the holiday.'))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (h: Holiday) => {
    try {
      await api.delete(`/company/holidays/${encodeURIComponent(h.id)}`)
      setList((l) => l?.filter((x) => x.id !== h.id) ?? l)
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not remove it.'))
    }
  }

  return (
    <section className="bento p-5" aria-labelledby="holidays">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 id="holidays" className="font-semibold">
          Holidays
        </h3>
        <div className="flex items-center gap-1">
          <Button size="sm" variant="ghost" aria-label="Previous year" onClick={() => setYear((y) => y - 1)}>
            ‹
          </Button>
          <span className="w-12 text-center text-sm font-semibold tabular-nums">{year}</span>
          <Button size="sm" variant="ghost" aria-label="Next year" onClick={() => setYear((y) => y + 1)}>
            ›
          </Button>
        </div>
      </div>
      <p className="mb-3 text-sm text-muted-foreground">Leave doesn’t count these days (optional holidays still count). With the sandwich rule, a holiday between two leave days does.</p>
      <form onSubmit={add} noValidate className="mb-4 grid items-start gap-2 sm:grid-cols-[1fr_10rem_auto_auto]">
        <FormField id="holiday-name" label="Holiday" value={name} error={errors.name} onChange={(e) => (setName(e.target.value), setErrors((x) => ({ ...x, name: undefined })))} />
        <FormField id="holiday-date" label="Date" type="date" value={date} error={errors.date} onChange={(e) => (setDate(e.target.value), setErrors((x) => ({ ...x, date: undefined })))} />
        <label className="flex items-center gap-2 text-sm sm:mt-7">
          <Switch checked={optional} onCheckedChange={setOptional} /> Optional
        </label>
        <Button type="submit" className="sm:mt-6" disabled={saving}>
          Add
        </Button>
      </form>
      {!list ? (
        <Skeleton className="h-12" />
      ) : list.length === 0 ? (
        <p className="text-sm text-muted-foreground">No holidays for {year} yet.</p>
      ) : (
        <ul className="divide-y divide-edge">
          {list.map((h) => (
            <li key={h.id} className="flex items-center gap-3 py-2 text-sm">
              <span className="w-36 shrink-0 tabular-nums text-muted-foreground">{dayLabel(h.date)}</span>
              <span className="min-w-0 flex-1 truncate font-medium">{h.name}</span>
              {h.isOptional && <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">Optional</span>}
              {h.location && <span className="text-xs text-muted-foreground">{h.location.name}</span>}
              <Button size="icon-sm" variant="ghost" aria-label={`Remove ${h.name}`} onClick={() => void remove(h)}>
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** Settings → Leave policy: every company sets its own leave types, rules and holidays (docs/18_LEAVE.md). */
export default function LeaveSection() {
  return (
    <>
      <SectionTitle title="Leave policy">Your company’s own rules: which leave you give, how it’s credited, probation, sandwich, limits and holidays. The leave year and weekend are under General.</SectionTitle>
      <div className="space-y-5">
        <LeaveTypes />
        <Holidays />
      </div>
    </>
  )
}
