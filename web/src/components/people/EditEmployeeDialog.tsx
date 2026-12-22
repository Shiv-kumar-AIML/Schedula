import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { apiErrorMessage } from '@/lib/utils'
import { EMPLOYMENT_LABELS, type Department, type Employee, type EmploymentType, type WorkLocation } from '@/types/employee'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import FormField from '@/components/shared/FormField'

interface Form {
  firstName: string
  lastName: string
  employeeCode: string
  designation: string
  departmentId: string
  managerId: string
  locationId: string
  employmentType: EmploymentType
  joiningDate: string
  probationEndsOn: string
}

const fromEmployee = (e: Employee): Form => ({
  firstName: e.firstName,
  lastName: e.lastName,
  employeeCode: e.employeeCode ?? '',
  designation: e.designation ?? '',
  departmentId: e.department?.id ?? '',
  managerId: e.manager?.id ?? '',
  locationId: e.location?.id ?? '',
  employmentType: e.employmentType,
  joiningDate: e.joiningDate ?? '',
  probationEndsOn: e.probationEndsOn ?? '',
})

/**
 * HR edits someone's job details. For someone who joined through a company join link and filled
 * them in themselves, this is the review: correct what's wrong, then "Save and confirm" (D37).
 * Mount it only while open.
 */
export default function EditEmployeeDialog({ employee, onOpenChange, onSaved }: { employee: Employee; onOpenChange: (open: boolean) => void; onSaved: () => void }) {
  const initial = useMemo(() => fromEmployee(employee), [employee])
  const [form, setForm] = useState<Form>(initial)
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState<'save' | 'confirm' | null>(null)
  const [options, setOptions] = useState<{ departments: Department[]; locations: WorkLocation[]; people: Employee[] } | null>(null)

  useEffect(() => {
    let live = true
    Promise.all([
      api.get<{ departments: Department[] }>('/company/departments'),
      api.get<{ locations: WorkLocation[] }>('/company/locations'),
      api.get<{ employees: Employee[] }>('/employees', { params: { status: 'ACTIVE' } }),
    ])
      .then(([d, l, p]) => live && setOptions({ departments: d.data.departments, locations: l.data.locations, people: p.data.employees.filter((x) => x.id !== employee.id) }))
      .catch((err) => live && setFormError(apiErrorMessage(err, 'Could not load the form.')))
    return () => {
      live = false
    }
  }, [employee.id])

  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((f) => ({ ...f, [key]: value }))
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }))
    setFormError('')
  }

  /** Only the fields that changed, in the API's shape. */
  const changes = () => {
    const out: Record<string, unknown> = {}
    const nullable = (v: string) => v.trim() || null
    if (form.firstName.trim() !== initial.firstName) out.firstName = form.firstName.trim()
    if (form.lastName.trim() !== initial.lastName) out.lastName = form.lastName.trim()
    if (form.employeeCode.trim() !== initial.employeeCode) out.employeeCode = nullable(form.employeeCode)
    if (form.designation.trim() !== initial.designation) out.designation = nullable(form.designation)
    if (form.departmentId !== initial.departmentId) out.departmentId = form.departmentId || null
    if (form.managerId !== initial.managerId) out.managerId = form.managerId || null
    if (form.locationId !== initial.locationId) out.locationId = form.locationId || null
    if (form.employmentType !== initial.employmentType) out.employmentType = form.employmentType
    if (form.joiningDate !== initial.joiningDate && form.joiningDate) out.joiningDate = form.joiningDate
    if (form.probationEndsOn !== initial.probationEndsOn) out.probationEndsOn = form.probationEndsOn || null
    return out
  }

  const submit = async (confirm: boolean, event?: FormEvent) => {
    event?.preventDefault()
    const e: typeof errors = {}
    if (!form.firstName.trim()) e.firstName = 'Enter their first name.'
    if (form.employeeCode && !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(form.employeeCode.trim())) e.employeeCode = 'Use letters, numbers and - _ . /'
    if (form.probationEndsOn && form.joiningDate && form.probationEndsOn < form.joiningDate) e.probationEndsOn = 'Probation can’t end before they join.'
    setErrors(e)
    if (Object.values(e).some(Boolean)) return
    setSaving(confirm ? 'confirm' : 'save')
    try {
      const body = changes()
      if (Object.keys(body).length) await api.patch(`/employees/${encodeURIComponent(employee.id)}`, body)
      if (confirm) await api.post(`/employees/${encodeURIComponent(employee.id)}/review`)
      toast.success(confirm ? `${form.firstName.trim()}’s details are confirmed` : 'Saved')
      onSaved()
      onOpenChange(false)
    } catch (err) {
      const message = apiErrorMessage(err, 'Could not save.')
      const code = (err as { response?: { data?: { code?: string } } }).response?.data?.code
      if (code === 'CODE_TAKEN') setErrors({ employeeCode: message })
      else if (code === 'MANAGER_LOOP') setErrors({ managerId: message })
      else setFormError(message)
    } finally {
      setSaving(null)
    }
  }

  const select = (id: string, label: string, value: string, onChange: (v: string) => void, items: { value: string; label: string }[], empty: string, error?: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect id={id} value={value} aria-invalid={!!error} onChange={(e) => onChange(e.target.value)}>
        <NativeSelectOption value="">{empty}</NativeSelectOption>
        {items.map((i) => (
          <NativeSelectOption key={i.value} value={i.value}>
            {i.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{employee.needsReview ? `Review ${employee.name}` : `Edit ${employee.name}`}</DialogTitle>
          <DialogDescription>
            {employee.needsReview
              ? `${employee.firstName} joined via “${employee.joinedViaLink ?? 'a join link'}” and filled these in. Correct anything that’s wrong, then confirm.`
              : `${employee.workEmail} · Their personal details stay theirs.`}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => submit(false, e)} noValidate className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
          <FormField id="ed-first" label="First name" value={form.firstName} error={errors.firstName} onChange={(e) => set('firstName', e.target.value)} />
          <FormField id="ed-last" label="Last name" value={form.lastName} onChange={(e) => set('lastName', e.target.value)} />
          <FormField id="ed-code" label="Employee ID" value={form.employeeCode} error={errors.employeeCode} onChange={(e) => set('employeeCode', e.target.value)} />
          <FormField id="ed-designation" label="Designation" value={form.designation} onChange={(e) => set('designation', e.target.value)} />
          {select('ed-department', 'Department', form.departmentId, (v) => set('departmentId', v), options?.departments.map((d) => ({ value: d.id, label: d.name })) ?? [], 'No department')}
          {select('ed-manager', 'Reports to', form.managerId, (v) => set('managerId', v), options?.people.map((p) => ({ value: p.id, label: `${p.name}${p.designation ? ` — ${p.designation}` : ''}` })) ?? [], 'No manager', errors.managerId)}
          {select('ed-location', 'Office', form.locationId, (v) => set('locationId', v), options?.locations.map((l) => ({ value: l.id, label: l.name })) ?? [], 'Not set')}
          <div className="space-y-1.5">
            <Label htmlFor="ed-type">Employment type</Label>
            <NativeSelect id="ed-type" value={form.employmentType} onChange={(e) => set('employmentType', e.target.value as EmploymentType)}>
              {(Object.keys(EMPLOYMENT_LABELS) as EmploymentType[]).map((t) => (
                <NativeSelectOption key={t} value={t}>
                  {EMPLOYMENT_LABELS[t]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
          <FormField id="ed-joining" label="Joining date" type="date" value={form.joiningDate} onChange={(e) => set('joiningDate', e.target.value)} />
          <div className="space-y-1.5">
            <Label htmlFor="ed-probation">Probation ends</Label>
            <Input id="ed-probation" type="date" value={form.probationEndsOn} aria-invalid={!!errors.probationEndsOn} onChange={(e) => set('probationEndsOn', e.target.value)} />
            {errors.probationEndsOn && <p className="text-xs text-destructive">{errors.probationEndsOn}</p>}
          </div>
          {formError && <p className="col-span-full text-sm font-medium text-destructive">{formError}</p>}
          <div className="col-span-full flex flex-wrap justify-end gap-2 border-t border-edge pt-4">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant={employee.needsReview ? 'outline' : 'default'} disabled={!!saving || !options}>
              {saving === 'save' ? 'Saving…' : 'Save'}
            </Button>
            {employee.needsReview && (
              <Button type="button" disabled={!!saving || !options} onClick={() => submit(true)}>
                {saving === 'confirm' ? 'Confirming…' : 'Save and confirm'}
              </Button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
