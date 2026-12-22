import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { apiErrorMessage } from '@/lib/utils'
import { ROLE_LABELS } from '@/types/auth'
import { Button } from '@/components/ui/button'
import AuthShell from '@/components/shared/AuthShell'
import FormField from '@/components/shared/FormField'

const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

// A hint only — the API decides (services/InvitationService.ts has the full list).
const PERSONAL_DOMAINS = ['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'icloud.com', 'proton.me']

// Signed in, no workspace yet: join one you were invited to, or start your company's.
export default function Onboarding() {
  const { me, createWorkspace, acceptInvitation, logout } = useAuth()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [nameError, setNameError] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const invites = me?.pendingInvitations ?? []
  const domain = me?.user.email.split('@')[1]?.toLowerCase() ?? ''
  const personal = PERSONAL_DOMAINS.includes(domain)

  const create = async (event: FormEvent) => {
    event.preventDefault()
    if (name.trim().length < 2) return setNameError('Enter your company or team name')
    if (name.includes('@')) return setNameError('Use your company’s name (like Shiva Roots), not an email address.')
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
      navigate('/app/welcome', { replace: true })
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
              <li key={invite.id} className="panel flex items-center justify-between gap-3 p-3">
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
        {personal ? (
          <p className="mt-3 rounded-lg border border-rose/50 bg-rose/10 px-3 py-2.5 text-sm font-medium">
            A workspace belongs to a company email domain, and <span className="font-medium">@{domain}</span> is a personal address. Sign in with your work
            account (like you@yourcompany.com) to create your company’s workspace.
          </p>
        ) : (
          domain && (
            // What the workspace will be locked to, and the timezone it starts in (design 03).
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <div className="panel px-3 py-2.5">
                <p className="text-sm font-bold">Your domain</p>
                <p className="text-xs text-muted-foreground">Only @{domain} emails can join</p>
              </div>
              <div className="panel px-3 py-2.5">
                <p className="text-sm font-bold">Timezone</p>
                <p className="truncate text-xs text-muted-foreground">{browserTimeZone().replace(/_/g, ' ')}</p>
              </div>
            </div>
          )
        )}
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
          <p className="text-center text-xs text-muted-foreground">Next: connect your calendar and invite your team.</p>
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
