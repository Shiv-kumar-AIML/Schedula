import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import api from '@/lib/api'
import { authErrorMessage } from '@/lib/authErrors'
import { apiErrorMessage } from '@/lib/utils'
import { ROLE_LABELS, type OrganizationRole } from '@/types/auth'
import { Button } from '@/components/ui/button'
import AuthShell from '@/components/shared/AuthShell'
import ProviderButtons from '@/components/auth/ProviderButtons'

interface Preview {
  organizationName: string
  invitedBy: string | null
  role: OrganizationRole
  email: string | null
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

  const join = async () => {
    setJoining(true)
    setJoinError(null)
    try {
      await acceptInvitation({ token })
      navigate('/app', { replace: true })
    } catch (err) {
      setJoinError(apiErrorMessage(err, 'Could not join this workspace.'))
      setJoining(false)
    }
  }

  if (loadError) {
    return (
      <AuthShell title="Invite not available" subtitle={loadError}>
        <Link to="/sign-in" className="text-sm text-violet hover:underline">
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
  return (
    <AuthShell title={`Join ${preview.organizationName}`} subtitle={`${who} to join as ${ROLE_LABELS[preview.role]}.`}>
      {preview.email && <p className="mb-5 text-sm text-muted-foreground">This invite is for {preview.email}.</p>}
      {joinError && <p className="mb-5 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{joinError}</p>}
      {me ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Signed in as {me.user.email}.</p>
          <Button size="lg" className="w-full" onClick={join} disabled={joining}>
            {alreadyMember ? 'Open workspace' : joining ? 'Joining…' : `Join ${preview.organizationName}`}
          </Button>
        </div>
      ) : (
        <ProviderButtons inviteToken={token} />
      )}
    </AuthShell>
  )
}
