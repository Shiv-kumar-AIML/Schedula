import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { authErrorMessage } from '@/lib/authErrors'
import { apiErrorMessage, safeNext } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import AuthShell from '@/components/shared/AuthShell'
import FormField from '@/components/shared/FormField'
import ProviderButtons from '@/components/auth/ProviderButtons'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// Development-only email/password form, shown when the API allows it (ALLOW_PASSWORD_LOGIN).
function DevPasswordSignIn() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({ email: '', password: '' })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const update = (field: keyof typeof form, value: string) => {
    setForm((f) => ({ ...f, [field]: value }))
    setErrors((e) => ({ ...e, [field]: '' }))
    setFormError(null)
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault()
    const next: Record<string, string> = {}
    if (!EMAIL_PATTERN.test(form.email.trim())) next.email = 'Enter a valid email address'
    if (!form.password) next.password = 'Password is required'
    setErrors(next)
    if (Object.values(next).some(Boolean)) return
    setSubmitting(true)
    try {
      await login(form.email.trim(), form.password)
      navigate(safeNext(params, '/app'), { replace: true })
    } catch (err) {
      setFormError(apiErrorMessage(err, 'Could not sign in. Please try again.'))
    } finally {
      setSubmitting(false)
    }
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
        Developer sign-in with a password
      </button>
    )
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4 rounded-xl border border-dashed border-edge/50 p-4" noValidate>
      <p className="text-xs text-muted-foreground">Development only. Turn off with ALLOW_PASSWORD_LOGIN=false.</p>
      <FormField id="email" label="Email" type="email" autoComplete="email" value={form.email} error={errors.email} onChange={(e) => update('email', e.target.value)} />
      <FormField id="password" label="Password" type="password" autoComplete="current-password" value={form.password} error={errors.password} onChange={(e) => update('password', e.target.value)} />
      {formError && <p className="text-sm text-destructive">{formError}</p>}
      <div className="flex items-center justify-between gap-3">
        <Button type="submit" disabled={submitting}>
          {submitting ? 'Signing in…' : 'Sign in'}
        </Button>
        <Link to="/sign-up" className="text-xs text-muted-foreground hover:text-foreground">
          Create a dev account
        </Link>
      </div>
    </form>
  )
}

export default function SignIn() {
  const { config } = useAuth()
  const [params] = useSearchParams()
  const error = authErrorMessage(params.get('error'))

  return (
    <AuthShell title="Sign in to Skedula" subtitle="Use your work Google or Microsoft account.">
      {error && <p className="mb-5 rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">{error}</p>}
      <ProviderButtons />
      {config?.passwordLogin && (
        <div className="mt-8">
          <DevPasswordSignIn />
        </div>
      )}
    </AuthShell>
  )
}
