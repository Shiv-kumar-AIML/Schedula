import { useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { X } from 'lucide-react'
import api from '@/lib/api'
import { apiErrorMessage } from '@/lib/utils'
import type { EmployeePersonal } from '@/types/employee'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import FormField from '@/components/shared/FormField'

const PHONE = /^\+?[0-9 ()-]{7,20}$/
const phoneError = (v: string) => (!v.trim() ? undefined : !PHONE.test(v.trim()) || v.replace(/\D/g, '').length < 10 ? 'Enter a full phone number with at least 10 digits.' : undefined)

type Field = 'phone' | 'personalEmail' | 'dateOfBirth' | 'pronouns' | 'bio' | 'emergencyContactName' | 'emergencyContactRelation' | 'emergencyContactPhone'
type Form = Record<Field, string>

const fromPersonal = (p: EmployeePersonal | null): Form => ({
  phone: p?.phone ?? '',
  personalEmail: p?.personalEmail ?? '',
  dateOfBirth: p?.dateOfBirth ?? '',
  pronouns: p?.pronouns ?? '',
  bio: p?.bio ?? '',
  emergencyContactName: p?.emergencyContactName ?? '',
  emergencyContactRelation: p?.emergencyContactRelation ?? '',
  emergencyContactPhone: p?.emergencyContactPhone ?? '',
})

const SectionLabel = ({ children }: { children: ReactNode }) => <p className="col-span-full pt-2 text-[11px] font-bold tracking-wide text-muted-foreground uppercase">{children}</p>

/**
 * The details someone keeps about themselves (only they and HR see them, D34). Used by the
 * welcome steps (`full` off: no bio or skills) and Settings → Profile. `actions` renders the
 * buttons, given whether it is saving and whether anything changed.
 */
export default function PersonalDetailsForm({
  personal,
  onSaved,
  full = false,
  note,
  actions,
}: {
  personal: EmployeePersonal | null
  onSaved: (p: EmployeePersonal) => void
  full?: boolean
  note?: ReactNode
  actions: (state: { saving: boolean; dirty: boolean; reset: () => void }) => ReactNode
}) {
  const [form, setForm] = useState<Form>(() => fromPersonal(personal))
  const [skills, setSkills] = useState<string[]>(personal?.skills ?? [])
  const [skillDraft, setSkillDraft] = useState('')
  const [errors, setErrors] = useState<Partial<Form>>({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [base, setBase] = useState(() => ({
    form: fromPersonal(personal),
    skills: personal?.skills ?? [],
  }))
  const dirty = JSON.stringify(form) !== JSON.stringify(base.form) || skills.join('\n') !== base.skills.join('\n')

  const set = (key: Field, value: string) => {
    setForm((f) => ({ ...f, [key]: value }))
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }))
    setFormError('')
  }
  const reset = () => {
    setForm(base.form)
    setSkills(base.skills)
    setErrors({})
    setFormError('')
  }
  const addSkill = () => {
    const s = skillDraft.trim().slice(0, 40)
    if (s && !skills.some((x) => x.toLowerCase() === s.toLowerCase()) && skills.length < 20) setSkills([...skills, s])
    setSkillDraft('')
  }
  const onSkillKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      addSkill()
    } else if (e.key === 'Backspace' && !skillDraft && skills.length) {
      setSkills(skills.slice(0, -1))
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const e: Partial<Form> = {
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
    const pending = skillDraft.trim() ? [...skills, skillDraft.trim().slice(0, 40)] : skills
    try {
      const { data } = await api.put<{ personal: EmployeePersonal }>('/employees/me/personal', {
        phone: blankToNull(form.phone),
        personalEmail: blankToNull(form.personalEmail),
        dateOfBirth: blankToNull(form.dateOfBirth),
        pronouns: blankToNull(form.pronouns),
        emergencyContactName: blankToNull(form.emergencyContactName),
        emergencyContactRelation: blankToNull(form.emergencyContactRelation),
        emergencyContactPhone: blankToNull(form.emergencyContactPhone),
        ...(full ? { bio: blankToNull(form.bio), skills: pending } : {}),
      })
      const saved = fromPersonal(data.personal)
      setForm(saved)
      setSkills(data.personal.skills)
      setSkillDraft('')
      setBase({ form: saved, skills: data.personal.skills })
      onSaved(data.personal)
    } catch (err) {
      setFormError(apiErrorMessage(err, 'Could not save your details.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField id="me-phone" label="Phone" type="tel" autoComplete="tel" value={form.phone} error={errors.phone} onChange={(e) => set('phone', e.target.value)} />
        <FormField id="me-email" label="Personal email (optional)" type="email" value={form.personalEmail} error={errors.personalEmail} onChange={(e) => set('personalEmail', e.target.value)} />
        <FormField id="me-dob" label="Date of birth (optional)" type="date" value={form.dateOfBirth} error={errors.dateOfBirth} onChange={(e) => set('dateOfBirth', e.target.value)} />
        <FormField id="me-pronouns" label="Pronouns (optional)" placeholder="e.g. she/her" value={form.pronouns} onChange={(e) => set('pronouns', e.target.value)} />
        {full && (
          <>
            <div className="col-span-full space-y-1.5">
              <Label htmlFor="me-bio">About you (optional)</Label>
              <Textarea id="me-bio" rows={3} maxLength={500} placeholder="What you work on, what people can ask you about" value={form.bio} onChange={(e) => set('bio', e.target.value)} />
            </div>
            <div className="col-span-full space-y-1.5">
              <Label htmlFor="me-skills">Skills (optional)</Label>
              <div className="flex min-h-11 flex-wrap items-center gap-1.5 rounded-[9px] border border-edge bg-card px-2 py-1.5">
                {skills.map((s) => (
                  <span key={s} className="inline-flex items-center gap-1 rounded-md bg-brand-soft px-2 py-0.5 text-sm font-medium text-brand-text">
                    {s}
                    <button type="button" aria-label={`Remove ${s}`} onClick={() => setSkills(skills.filter((x) => x !== s))} className="rounded hover:bg-brand/10">
                      <X className="size-3.5" />
                    </button>
                  </span>
                ))}
                <Input
                  id="me-skills"
                  value={skillDraft}
                  onChange={(e) => setSkillDraft(e.target.value)}
                  onKeyDown={onSkillKey}
                  onBlur={addSkill}
                  placeholder={skills.length ? '' : 'Type a skill and press Enter'}
                  className="h-8 min-w-32 flex-1 border-0 bg-transparent px-1 shadow-none focus-visible:ring-0"
                />
              </div>
            </div>
          </>
        )}
        <SectionLabel>Emergency contact</SectionLabel>
        <FormField id="me-ec-name" label="Name" value={form.emergencyContactName} onChange={(e) => set('emergencyContactName', e.target.value)} />
        <FormField id="me-ec-relation" label="Relation" placeholder="e.g. Father" value={form.emergencyContactRelation} onChange={(e) => set('emergencyContactRelation', e.target.value)} />
        <div className="col-span-full">
          <FormField
            id="me-ec-phone"
            label="Their phone"
            type="tel"
            value={form.emergencyContactPhone}
            error={errors.emergencyContactPhone}
            onChange={(e) => set('emergencyContactPhone', e.target.value)}
          />
        </div>
      </div>
      {note}
      {formError && <p className="text-sm font-medium text-destructive">{formError}</p>}
      {actions({ saving, dirty, reset })}
    </form>
  )
}
