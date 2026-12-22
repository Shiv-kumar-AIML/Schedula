import { useCallback, useEffect, useState } from 'react'
import { Laptop, Smartphone } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { apiErrorMessage } from '@/lib/utils'
import { useAuth } from '@/contexts/AuthContext'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import SectionTitle from './SectionTitle'

interface SignedInSession {
  id: string
  deviceLabel: string | null
  createdAt: string
  lastSeenAt: string
  current: boolean
}

const PROVIDER = { GOOGLE: 'Google', MICROSOFT: 'Microsoft' } as const

const ago = (iso: string) => {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (minutes < 20) return 'Active now'
  if (minutes < 60) return `Active ${minutes} minutes ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `Active ${hours} hour${hours === 1 ? '' : 's'} ago`
  const days = Math.round(hours / 24)
  return `Active ${days} day${days === 1 ? '' : 's'} ago`
}

const isPhone = (label: string | null) => !!label && /iPhone|Android|iPad/.test(label)

/** Where you're signed in, so a lost laptop can be signed out. */
export default function SecuritySection() {
  const { me } = useAuth()
  const [sessions, setSessions] = useState<SignedInSession[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(() => api.get<{ sessions: SignedInSession[] }>('/auth/sessions').then((r) => setSessions(r.data.sessions)), [])

  useEffect(() => {
    let live = true
    api.get<{ sessions: SignedInSession[] }>('/auth/sessions').then(
      (r) => live && setSessions(r.data.sessions),
      (err) => live && toast.error(apiErrorMessage(err, 'Could not load your devices.')),
    )
    return () => {
      live = false
    }
  }, [])

  const signOut = async (id: string) => {
    setBusy(id)
    try {
      await api.delete(`/auth/sessions/${id}`)
      toast.success('Signed out. That device is fully out within 15 minutes.')
      await load()
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not sign that device out.'))
    } finally {
      setBusy(null)
    }
  }
  const signOutOthers = async () => {
    setBusy('others')
    try {
      const { data } = await api.post<{ signedOut: number }>('/auth/sessions/sign-out-others', {})
      toast.success(data.signedOut ? `Signed out of ${data.signedOut} other device${data.signedOut === 1 ? '' : 's'}.` : 'You weren’t signed in anywhere else.')
      await load()
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not sign out your other devices.'))
    } finally {
      setBusy(null)
    }
  }

  const accounts = me?.connectedAccounts ?? []
  const others = sessions?.filter((s) => !s.current).length ?? 0

  return (
    <div>
      <SectionTitle title="Sign-in & security">
        {accounts.length
          ? `You sign in with ${accounts.map((a) => `${PROVIDER[a.provider as keyof typeof PROVIDER] ?? a.provider} (${a.email})`).join(' or ')}. Skedula never stores your password.`
          : 'Skedula never stores a password for your company sign-in.'}
      </SectionTitle>
      {!sessions ? (
        <Skeleton className="h-40" />
      ) : (
        <ul className="bento divide-y divide-edge px-4">
          {sessions.map((s) => {
            const Icon = isPhone(s.deviceLabel) ? Smartphone : Laptop
            return (
              <li key={s.id} className="flex items-center gap-3 py-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                  <Icon className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {s.deviceLabel ?? 'Another device'}
                    {s.current && <span className="rounded-md bg-mint/15 px-2 py-0.5 text-[11px] font-semibold text-mint">This device</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {s.current ? 'Active now' : ago(s.lastSeenAt)} · signed in{' '}
                    {new Date(s.createdAt).toLocaleDateString([], {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                    })}
                  </p>
                </div>
                {!s.current && (
                  <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => signOut(s.id)}>
                    {busy === s.id ? 'Signing out…' : 'Sign out'}
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {others > 0 && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">Lost a device? Sign out of every other one.</p>
          <Button variant="outline" disabled={busy !== null} onClick={signOutOthers}>
            {busy === 'others' ? 'Signing out…' : 'Sign out everywhere else'}
          </Button>
        </div>
      )}
    </div>
  )
}
