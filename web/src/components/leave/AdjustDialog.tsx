import { useEffect, useState, type FormEvent } from 'react'
import api from '@/lib/api'
import { apiErrorMessage } from '@/lib/utils'
import type { Employee } from '@/types/employee'
import { daysText, type LeaveBalances } from '@/types/leave'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import FormField from '@/components/shared/FormField'

/** HR adds or takes away days from someone's balance, with a reason the person sees. */
export default function AdjustDialog({ onOpenChange, onDone }: { onOpenChange: (open: boolean) => void; onDone: () => void }) {
  const [people, setPeople] = useState<Employee[] | null>(null)
  const [employeeId, setEmployeeId] = useState('')
  const [balances, setBalances] = useState<LeaveBalances | null>(null)
  const [typeId, setTypeId] = useState('')
  const [days, setDays] = useState('')
  const [note, setNote] = useState('')
  const [errors, setErrors] = useState<{ employee?: string; days?: string; note?: string }>({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let live = true
    api.get<{ employees: Employee[] }>('/employees').then(
      (r) => live && setPeople(r.data.employees.filter((e) => e.status !== 'EXITED')),
      (err) => live && setFormError(apiErrorMessage(err, 'Could not load people.')),
    )
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    if (!employeeId) return
    let live = true
    api.get<LeaveBalances>('/leave/balances', { params: { employeeId } }).then(
      (r) => {
        if (!live) return
        setBalances(r.data)
        setTypeId((t) => (r.data.balances.some((b) => b.leaveType.id === t) ? t : (r.data.balances.find((b) => !b.leaveType.unlimited)?.leaveType.id ?? '')))
      },
      (err) => live && setFormError(apiErrorMessage(err, 'Could not load the balance.')),
    )
    return () => {
      live = false
    }
  }, [employeeId])

  const current = balances?.balances.find((b) => b.leaveType.id === typeId)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const n = Number(days)
    const e: typeof errors = {}
    if (!employeeId) e.employee = 'Pick someone.'
    if (!days || !Number.isFinite(n) || n === 0 || !Number.isInteger(n * 2)) e.days = 'Whole or half days, e.g. 2 or -0.5.'
    if (note.trim().length < 3) e.note = 'Say why — they’ll see it.'
    setErrors(e)
    if (Object.values(e).some(Boolean) || !typeId) return
    setSaving(true)
    try {
      await api.post('/leave/adjustments', { employeeId, leaveTypeId: typeId, days: n, note: note.trim() })
      onDone()
      onOpenChange(false)
    } catch (err) {
      setFormError(apiErrorMessage(err, 'Could not adjust the balance.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Adjust a balance</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="adjust-person">Person</Label>
            <NativeSelect id="adjust-person" value={employeeId} aria-invalid={!!errors.employee} onChange={(e) => (setEmployeeId(e.target.value), setBalances(null), setErrors((x) => ({ ...x, employee: undefined })))}>
              <NativeSelectOption value="">{people ? 'Pick someone' : 'Loading…'}</NativeSelectOption>
              {(people ?? []).map((p) => (
                <NativeSelectOption key={p.id} value={p.id}>
                  {p.name}
                  {p.designation ? ` — ${p.designation}` : ''}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {errors.employee && <p className="text-xs text-destructive">{errors.employee}</p>}
          </div>
          {balances && (
            <div className="space-y-1.5">
              <Label htmlFor="adjust-type">Leave type</Label>
              <NativeSelect id="adjust-type" value={typeId} onChange={(e) => setTypeId(e.target.value)}>
                {balances.balances
                  .filter((b) => !b.leaveType.unlimited)
                  .map((b) => (
                    <NativeSelectOption key={b.leaveType.id} value={b.leaveType.id}>
                      {b.leaveType.name} — {daysText(b.balance)} now
                    </NativeSelectOption>
                  ))}
              </NativeSelect>
            </div>
          )}
          <FormField
            id="adjust-days"
            label="Days (use − to take away)"
            inputMode="decimal"
            value={days}
            placeholder="e.g. 2 or -0.5"
            error={errors.days}
            onChange={(e) => (setDays(e.target.value), setErrors((x) => ({ ...x, days: undefined })))}
          />
          {current && Number(days) && Number.isFinite(Number(days)) ? <p className="-mt-2 text-xs text-muted-foreground">New balance: {daysText(current.balance + Number(days))}</p> : null}
          <FormField id="adjust-note" label="Why" value={note} placeholder="e.g. Worked on the launch weekend" error={errors.note} onChange={(e) => (setNote(e.target.value), setErrors((x) => ({ ...x, note: undefined })))} />
          {formError && <p className="text-sm font-medium text-destructive">{formError}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !typeId}>
              {saving ? 'Saving…' : 'Adjust'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
