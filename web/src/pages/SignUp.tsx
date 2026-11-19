import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { apiErrorMessage } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import AuthShell from '@/components/shared/AuthShell'
import FormField from '@/components/shared/FormField'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

type Field = 'firstName' | 'lastName' | 'email' | 'password' | 'organizationName'

export default function SignUp() {
  const { register } = useAuth()
  const navigate = useNavigate()
  const [form, setForm] = useState<Record<Field, string>>({ firstName: '', lastName: '', email: '', password: '', organizationName: '' })
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const update = (field: Field, value: string) => {
    setForm((f) => ({ ...f, [field]: value }))
    setErrors((e) => ({ ...e, [field]: '' }))
    setFormError(null)
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault()
    const next: Partial<Record<Field, string>> = {}
    if (!form.firstName.trim()) next.firstName = 'First name is required'
    if (!EMAIL_PATTERN.test(form.email.trim())) next.email = 'Enter a valid email address'
    if (form.password.length < 8) next.password = 'Password must be at least 8 characters'
    if (form.organizationName.trim().length < 2) next.organizationName = 'Organization name is required'
    setErrors(next)
    if (Object.values(next).some(Boolean)) return

    setSubmitting(true)
    try {
      await register({
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        email: form.email.trim(),
        password: form.password,
        organizationName: form.organizationName.trim(),
        timezone: browserTimeZone(),
      })
      navigate('/app', { replace: true })
    } catch (err) {
      setFormError(apiErrorMessage(err, 'Could not create your workspace. Please try again.'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthShell title="Create your workspace" subtitle="Set up Skedula for your organization. You'll be its owner.">
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField id="firstName" label="First name" autoComplete="given-name" value={form.firstName} error={errors.firstName} onChange={(e) => update('firstName', e.target.value)} />
          <FormField id="lastName" label="Last name" autoComplete="family-name" value={form.lastName} onChange={(e) => update('lastName', e.target.value)} />
        </div>
        <FormField id="email" label="Work email" type="email" autoComplete="email" value={form.email} error={errors.email} onChange={(e) => update('email', e.target.value)} />
        <FormField id="password" label="Password" type="password" autoComplete="new-password" value={form.password} error={errors.password} onChange={(e) => update('password', e.target.value)} />
        <FormField id="organizationName" label="Organization name" autoComplete="organization" value={form.organizationName} error={errors.organizationName} onChange={(e) => update('organizationName', e.target.value)} />
        {formError && <p className="text-sm text-destructive">{formError}</p>}
        <Button type="submit" size="lg" className="w-full" disabled={submitting}>
          {submitting ? 'Creating…' : 'Create workspace'}
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Already have an account?{' '}
        <Link to="/sign-in" className="font-medium text-primary hover:underline">
          Sign in
        </Link>
      </p>
    </AuthShell>
  )
}
