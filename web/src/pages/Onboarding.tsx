import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { apiErrorMessage } from '@/lib/utils'
import { ROLE_LABELS } from '@/types/auth'
import { Button } from '@/components/ui/button'
import AuthShell from '@/components/shared/AuthShell'
import FormField from '@/components/shared/FormField'

const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

// Signed in, no workspace yet: join one you were invited to, or start your company's.
export default function Onboarding() {
  const { me, createWorkspace, acceptInvitation, logout } = useAuth()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [nameError, setNameError] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const invites = me?.pendingInvitations ?? []

  const create = async (event: FormEvent) => {
    event.preventDefault()
    if (name.trim().length < 2) return setNameError('Enter your company or team name')
    setBusy('create')
    setError(null)
    try {
      await createWorkspace(name.trim(), browserTimeZone())
      navigate('/app', { replace: true })
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not create the workspace.'))
      setBusy(null)
    }
  }

  const join = async (invitationId: string) => {
    setBusy(invitationId)
    setError(null)
    try {
      await acceptInvitation({ invitationId })
      navigate('/app', { replace: true })
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not join that workspace.'))
      setBusy(null)
    }
  }

  return (
    <AuthShell title={`Welcome, ${me?.user.firstName ?? 'there'}`} subtitle={`Signed in as ${me?.user.email}.`}>
      {invites.length > 0 && (
        <section className="mb-8">
          <h2 className="text-base font-semibold">You’ve been invited</h2>
          <ul className="mt-3 space-y-2">
            {invites.map((invite) => (
              <li key={invite.id} className="flex items-center justify-between gap-3 rounded-lg border bg-card p-3">
                <div className="min-w-0">
                  <p className="truncate font-medium">{invite.organization.name}</p>
                  <p className="text-xs text-muted-foreground">Join as {ROLE_LABELS[invite.role]}</p>
                </div>
                <Button onClick={() => join(invite.id)} disabled={busy !== null}>
                  {busy === invite.id ? 'Joining…' : 'Join'}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2 className="text-base font-semibold">{invites.length ? 'Or start a new workspace' : 'Start your company’s workspace'}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          You’ll be its owner and can invite your team next. Joining a colleague’s workspace? Ask them for an invite link.
        </p>
        <form onSubmit={create} className="mt-4 space-y-4" noValidate>
          <FormField
            id="workspace-name"
            label="Company or team name"
            placeholder="Mind Roots"
            value={name}
            maxLength={120}
            error={nameError}
            onChange={(e) => {
              setName(e.target.value)
              setNameError('')
            }}
          />
          <Button type="submit" size="lg" className="w-full" disabled={busy !== null}>
            {busy === 'create' ? 'Creating…' : 'Create workspace'}
          </Button>
        </form>
      </section>

      {error && <p className="mt-4 text-sm text-destructive">{error}</p>}

      <button
        type="button"
        onClick={async () => {
          await logout()
          navigate('/sign-in', { replace: true })
        }}
        className="mt-8 text-xs text-muted-foreground hover:text-foreground"
      >
        Use a different account
      </button>
    </AuthShell>
  )
}
