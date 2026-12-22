import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import api from '@/lib/api'
import { authErrorMessage } from '@/lib/authErrors'
import { apiErrorMessage } from '@/lib/utils'
import { formatDay } from '@/lib/employees'
import LazyOrb from '@/components/pimon/orb/LazyOrb'
import { ROLE_LABELS, type OrganizationRole } from '@/types/auth'
import { Button } from '@/components/ui/button'
import AuthShell from '@/components/shared/AuthShell'
import ProviderButtons from '@/components/auth/ProviderButtons'

interface Preview {
  organizationName: string
  invitedBy: string | null
  role: OrganizationRole
  email: string | null
  // Only accounts on this company domain can join (null = any).
  emailDomain: string | null
  // A joining link HR made for one person: greet them with their job (design C1).
  employee: {
    firstName: string
    lastName: string
    designation: string | null
    department: string | null
    manager: string | null
    joiningDate: string | null
    teams: string[]
  } | null
}

function Fact({ label, value }: { label: string; value: string | null }) {
  if (!value) return null
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium">{value}</span>
    </div>
  )
}

// /invite/:token — what the invite is, then sign in (the invite is accepted on the way back)
// or, if already signed in, join directly.
export default function InviteAccept() {
  const { token = '' } = useParams()
  const [params] = useSearchParams()
  const { me, acceptInvitation } = useAuth()
  const navigate = useNavigate()
  const [preview, setPreview] = useState<Preview | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [joining, setJoining] = useState(false)
  const [joinError, setJoinError] = useState<string | null>(authErrorMessage(params.get('error')))

  useEffect(() => {
    api
      .get<Preview>(`/invitations/preview/${encodeURIComponent(token)}`)
      .then(({ data }) => setPreview(data))
      .catch((err) => setLoadError(apiErrorMessage(err, 'This invite link isn’t valid.')))
  }, [token])

  const alreadyMember = !!preview && !!me?.organizations.some((o) => o.name === preview.organizationName)
  const wrongDomain = !!preview?.emailDomain && !!me && me.user.email.split('@')[1]?.toLowerCase() !== preview.emailDomain && !alreadyMember

  const join = async () => {
    setJoining(true)
    setJoinError(null)
    try {
      await acceptInvitation({ token })
      // Someone new goes through the three welcome steps first; a returning member doesn't.
      navigate(alreadyMember ? '/app' : '/app/welcome', { replace: true })
    } catch (err) {
      setJoinError(apiErrorMessage(err, 'Could not join this workspace.'))
      setJoining(false)
    }
  }

  if (loadError) {
    return (
      <AuthShell title="Invite not available" subtitle={loadError}>
        <Link to="/sign-in" className="text-sm text-brand hover:underline">
          Go to sign in
        </Link>
      </AuthShell>
    )
  }

  if (!preview) {
    return (
      <AuthShell title="Opening your invite…" subtitle="One moment.">
        <div className="h-24" />
      </AuthShell>
    )
  }

  const who = preview.invitedBy ? `${preview.invitedBy} invited you` : 'You’ve been invited'
  const employee = preview.employee
  return (
    <AuthShell
      title={employee ? `Welcome to ${preview.organizationName}, ${employee.firstName}` : `Join ${preview.organizationName}`}
      subtitle={employee ? `Your joining link${preview.invitedBy ? ` from ${preview.invitedBy}` : ''}. Sign in with your work account to start.` : `${who} to join as ${ROLE_LABELS[preview.role]}.`}
      greeting={employee ? `Hi ${employee.firstName}! I’m Pimon. I’ll help you settle in: meetings, your team, questions — just ask.` : undefined}
    >
      {employee && <LazyOrb mood="idle" className="-mt-2 mb-3 size-20 lg:hidden" />}
      {employee && (
        <div className="panel mb-5 divide-y divide-edge/60 px-4 py-1.5">
          <Fact label="Role" value={[employee.designation, employee.department].filter(Boolean).join(' · ') || null} />
          <Fact label="Reports to" value={employee.manager} />
          <Fact label="Teams" value={employee.teams.length ? employee.teams.join(', ') : null} />
          <Fact label="Starts" value={employee.joiningDate ? formatDay(employee.joiningDate) : null} />
        </div>
      )}
      {preview.email ? (
        <p className="mb-5 text-sm text-muted-foreground">This invite is for {preview.email}.</p>
      ) : (
        preview.emailDomain && (
          <p className="mb-5 text-sm text-muted-foreground">
            Use your <span className="font-medium text-foreground">@{preview.emailDomain}</span> work account to join.
          </p>
        )
      )}
      {joinError && <p className="mb-5 rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">{joinError}</p>}
      {me ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Signed in as {me.user.email}.</p>
          {wrongDomain && (
            <p className="rounded-lg border border-rose/50 bg-rose/10 px-3 py-2 text-sm font-medium">
              {preview.organizationName} only admits @{preview.emailDomain} accounts. Sign out, then continue with your work account.
            </p>
          )}
          <Button size="lg" className="w-full" onClick={join} disabled={joining || wrongDomain}>
            {alreadyMember ? 'Open workspace' : joining ? 'Joining…' : `Join ${preview.organizationName}`}
          </Button>
        </div>
      ) : (
        <ProviderButtons inviteToken={token} />
      )}
    </AuthShell>
  )
}
