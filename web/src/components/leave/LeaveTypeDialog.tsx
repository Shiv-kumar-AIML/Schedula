import { useState, type FormEvent, type ReactNode } from 'react'
import api from '@/lib/api'
import { apiErrorMessage, cn } from '@/lib/utils'
import { EMPLOYMENT_LABELS } from '@/types/employee'
import type { EmploymentType } from '@/types/employee'
import { ACCRUAL_LABELS, PERIOD_LABELS, type LeaveAccrual, type LeavePeriod, type LeaveType, type LeaveTypeRules } from '@/types/leave'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import FormField from '@/components/shared/FormField'
import { BASE } from '@/lib/leavePresets'

const ACCRUALS = Object.keys(ACCRUAL_LABELS) as LeaveAccrual[]
const PERIODS = Object.keys(PERIOD_LABELS) as LeavePeriod[]
const EMPLOYMENT = Object.keys(EMPLOYMENT_LABELS) as EmploymentType[]

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start justify-between gap-3 py-2">
      <span className="min-w-0">
        <span className="block text-sm font-medium">{label}</span>
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
      <Switch checked={checked} onCheckedChange={onChange} aria-label={label} />
    </label>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-3 rounded-xl border border-edge p-3">
      <legend className="px-1 text-xs font-semibold text-muted-foreground">{title}</legend>
      {children}
    </fieldset>
  )
}

const numOrNull = (v: string) => (v.trim() === '' ? null : Number(v))

/**
 * Add or edit one leave type: every rule a company may want, set by its HR. The API validates
 * again with the same schema (api services/LeaveService.ts leaveTypeSchema). Mount only while open.
 */
export default function LeaveTypeDialog({ editing, preset, onOpenChange, onSaved }: { editing?: LeaveType; preset?: LeaveTypeRules; onOpenChange: (o: boolean) => void; onSaved: (t: LeaveType) => void }) {
  const start: LeaveTypeRules = editing ?? preset ?? BASE
  const [r, setR] = useState<LeaveTypeRules>({ ...start })
  const [allowance, setAllowance] = useState(String(start.annualAllowance))
  const [carry, setCarry] = useState(String(start.carryForwardMax))
  const [limitDays, setLimitDays] = useState(start.limitDays == null ? '' : String(start.limitDays))
  const [maxRun, setMaxRun] = useState(start.maxConsecutiveDays == null ? '' : String(start.maxConsecutiveDays))
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const set = <K extends keyof LeaveTypeRules>(k: K, v: LeaveTypeRules[K]) => setR((x) => ({ ...x, [k]: v }))
  const clear = (k: string) => setErrors((e) => ({ ...e, [k]: undefined }))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const e: Record<string, string> = {}
    const half = (v: number) => Number.isFinite(v) && v >= 0 && Number.isInteger(v * 2)
    if (r.name.trim().length < 2) e.name = 'Give the leave a name.'
    if (!/^[A-Za-z0-9]{1,6}$/.test(r.code.trim())) e.code = 'Up to 6 letters or digits, like CL.'
    const a = Number(allowance || 0)
    if (!r.unlimited && !half(a)) e.allowance = 'Whole or half days.'
    else if (!r.unlimited && r.accrual !== 'MANUAL' && a <= 0) e.allowance = 'How many days a year?'
    const c = Number(carry || 0)
    if (!half(c)) e.carry = 'Whole or half days.'
    const ld = numOrNull(limitDays)
    if (ld != null && (!half(ld) || ld <= 0)) e.limitDays = 'More than 0, whole or half days.'
    if ((ld == null) !== (r.limitPeriod == null)) e.limitDays = 'Give both the days and the period, or neither.'
    const mr = numOrNull(maxRun)
    if (mr != null && (!Number.isInteger(mr) || mr < 1)) e.maxRun = 'A whole number of days.'
    setErrors(e)
    if (Object.keys(e).length) return
    const body = {
      ...r,
      name: r.name.trim(),
      code: r.code.trim().toUpperCase(),
      description: r.description?.trim() || null,
      annualAllowance: r.unlimited ? 0 : a,
      accrual: r.unlimited ? 'MANUAL' : r.accrual,
      carryForwardMax: c,
      limitDays: ld,
      maxConsecutiveDays: mr,
    }
    setSaving(true)
    try {
      const { data } = editing ? await api.put<{ leaveType: LeaveType }>(`/leave/types/${encodeURIComponent(editing.id)}`, body) : await api.post<{ leaveType: LeaveType }>('/leave/types', body)
      onSaved(data.leaveType)
      onOpenChange(false)
    } catch (err) {
      setFormError(apiErrorMessage(err, 'Could not save the leave type.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{editing ? `Edit ${editing.name}` : 'New leave type'}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_7rem_3.5rem]">
            <FormField id="lt-name" label="Name" value={r.name} error={errors.name} onChange={(e) => (set('name', e.target.value), clear('name'))} />
            <FormField id="lt-code" label="Code" value={r.code} maxLength={6} error={errors.code} onChange={(e) => (set('code', e.target.value.toUpperCase()), clear('code'))} />
            <div className="space-y-1.5">
              <Label htmlFor="lt-color">Colour</Label>
              <input id="lt-color" type="color" value={r.color ?? '#6366f1'} onChange={(e) => set('color', e.target.value)} className="h-9 w-full cursor-pointer rounded-lg border border-edge bg-card p-1" />
            </div>
          </div>

          <Group title="How much">
            <Toggle label="No fixed number of days" hint="Like loss of pay: people take it when needed." checked={r.unlimited} onChange={(v) => set('unlimited', v)} />
            {!r.unlimited && (
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField id="lt-allowance" label="Days a year" inputMode="decimal" value={allowance} error={errors.allowance} onChange={(e) => (setAllowance(e.target.value), clear('allowance'))} />
                <div className="space-y-1.5">
                  <Label htmlFor="lt-accrual">Days are added</Label>
                  <NativeSelect id="lt-accrual" value={r.accrual} onChange={(e) => set('accrual', e.target.value as LeaveAccrual)}>
                    {ACCRUALS.map((a) => (
                      <NativeSelectOption key={a} value={a}>
                        {ACCRUAL_LABELS[a]}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </div>
                <FormField id="lt-carry" label="Carry forward up to (days)" inputMode="decimal" value={carry} error={errors.carry} onChange={(e) => (setCarry(e.target.value), clear('carry'))} />
                <div className="self-end">
                  <Toggle label="Give less to people who join mid-year" checked={r.prorate} onChange={(v) => set('prorate', v)} />
                </div>
              </div>
            )}
            <Toggle label="Paid" checked={r.isPaid} onChange={(v) => set('isPaid', v)} />
          </Group>

          <Group title="Who can take it">
            <Toggle label="Allowed during probation" checked={r.allowedDuringProbation} onChange={(v) => set('allowedDuringProbation', v)} />
            <FormField
              id="lt-tenure"
              label="Only after this many days of service"
              type="number"
              min={0}
              value={String(r.minTenureDays)}
              onChange={(e) => set('minTenureDays', Math.max(0, Math.floor(Number(e.target.value) || 0)))}
            />
            <div className="space-y-1.5">
              <Label>Employment types (none = everyone)</Label>
              <div className="flex flex-wrap gap-1.5">
                {EMPLOYMENT.map((t) => {
                  const on = r.employmentTypes.includes(t)
                  return (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={on}
                      onClick={() => set('employmentTypes', on ? r.employmentTypes.filter((x) => x !== t) : [...r.employmentTypes, t])}
                      className={cn('min-h-9 rounded-lg border px-3 text-sm font-medium', on ? 'border-transparent bg-brand-soft text-brand-text' : 'border-edge bg-card hover:bg-muted')}
                    >
                      {EMPLOYMENT_LABELS[t]}
                    </button>
                  )
                })}
              </div>
            </div>
          </Group>

          <Group title="Limits">
            <div className="grid grid-cols-[1fr_auto] items-end gap-2">
              <FormField id="lt-limit" label="At most (days)" inputMode="decimal" placeholder="No limit" value={limitDays} error={errors.limitDays} onChange={(e) => (setLimitDays(e.target.value), clear('limitDays'))} />
              <div className={cn('space-y-1.5', errors.limitDays && 'mb-5')}>
                <Label htmlFor="lt-period" className="sr-only">
                  Per
                </Label>
                <NativeSelect id="lt-period" aria-label="Per" value={r.limitPeriod ?? ''} onChange={(e) => (set('limitPeriod', (e.target.value || null) as LeavePeriod | null), clear('limitDays'))}>
                  <NativeSelectOption value="">per…</NativeSelectOption>
                  {PERIODS.map((p) => (
                    <NativeSelectOption key={p} value={p}>
                      per {PERIOD_LABELS[p]}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField id="lt-run" label="Max days in a row" inputMode="numeric" placeholder="No limit" value={maxRun} error={errors.maxRun} onChange={(e) => (setMaxRun(e.target.value), clear('maxRun'))} />
              <FormField id="lt-notice" label="Apply this many days ahead" type="number" min={0} value={String(r.noticeDays)} onChange={(e) => set('noticeDays', Math.max(0, Math.floor(Number(e.target.value) || 0)))} />
            </div>
          </Group>

          <Group title="Counting and approval">
            <Toggle label="Count weekends in between" hint="The “sandwich rule”: leave on Friday and Monday also uses Saturday and Sunday." checked={r.sandwich} onChange={(v) => set('sandwich', v)} />
            <Toggle label="Half days allowed" checked={r.allowHalfDay} onChange={(v) => set('allowHalfDay', v)} />
            {!r.unlimited && <Toggle label="Can go below zero" hint="People can take leave before they earn it." checked={r.allowNegative} onChange={(v) => set('allowNegative', v)} />}
            <Toggle label="Needs approval" hint="If off, leave is booked straight away and the manager is told." checked={r.requiresApproval} onChange={(v) => set('requiresApproval', v)} />
          </Group>

          {formError && <p className="text-sm font-medium text-destructive">{formError}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving…' : editing ? 'Save' : 'Add leave type'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
