import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Check, ChevronDown, Copy, Link2, MessageSquare, UserPlus, X } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import api from '@/lib/api'
import { apiErrorMessage } from '@/lib/utils'
import { useAuth } from '@/contexts/AuthContext'
import { ADMIN_ROLES, ROLE_LABELS, type OrganizationRole } from '@/types/auth'
import type { Person } from '@/types/team'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import PageHeader from '@/components/shared/PageHeader'
import FormField from '@/components/shared/FormField'
import PersonRow from '@/components/people/PersonRow'
import { openDirectChat } from '@/lib/openChat'

interface PendingInvite {
  id: string
  email: string | null
  role: OrganizationRole
  expiresAt: string
}

const ROLE_OPTIONS: OrganizationRole[] = ['OWNER', 'ADMIN', 'MANAGER', 'MEMBER']
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function InviteDialog({
  open,
  onOpenChange,
  onCreated,
  isOwner,
  domain,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  onCreated: () => void
  isOwner: boolean
  // The company domain everyone must be on (null = legacy workspace, any email).
  domain: string | null
}) {
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<OrganizationRole>('MEMBER')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [link, setLink] = useState<{ url: string; email: string | null } | null>(null)
  const [copied, setCopied] = useState(false)

  const reset = () => {
    setEmail('')
    setRole('MEMBER')
    setError('')
    setLink(null)
    setCopied(false)
  }

  const create = async (event?: FormEvent, asLink = false) => {
    event?.preventDefault()
    if (!asLink && !EMAIL_PATTERN.test(email.trim())) return setError('Enter a valid email, or create a link anyone can use')
    if (!asLink && domain && email.trim().split('@')[1]?.toLowerCase() !== domain) return setError(`Only @${domain} emails can join this workspace`)
    setSaving(true)
    try {
      const { data } = await api.post<{ url: string }>('/invitations', { email: asLink ? null : email.trim(), role })
      setLink({ url: data.url, email: asLink ? null : email.trim() })
      onCreated()
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not create the invite.'))
    } finally {
      setSaving(false)
    }
  }

  const copy = async () => {
    if (!link) return
    await navigator.clipboard.writeText(link.url)
    setCopied(true)
    toast.success('Invite link copied')
  }

  const roles = (isOwner ? ['ADMIN', 'MANAGER', 'MEMBER'] : ['MANAGER', 'MEMBER']) as OrganizationRole[]

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o)
        if (!o) reset()
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Invite people</DialogTitle>
          {domain && <p className="text-sm text-muted-foreground">Only people with an @{domain} email can join.</p>}
        </DialogHeader>
        {link ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {link.email
                ? `Send this link to ${link.email}. It only works for that address.`
                : domain
                  ? `Anyone with an @${domain} email can use this link for 7 days.`
                  : 'Anyone with this link can join for 7 days.'}{' '}
              It’s shown
              only once.
            </p>
            <div className="flex items-center gap-2 rounded-lg border-2 border-edge bg-muted p-2">
              <code className="min-w-0 flex-1 truncate text-xs">{link.url}</code>
              <Button size="sm" variant={copied ? 'secondary' : 'default'} onClick={copy}>
                {copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
            <Button variant="outline" className="w-full" onClick={reset}>
              Invite someone else
            </Button>
          </div>
        ) : (
          <form onSubmit={create} className="space-y-4" noValidate>
            <FormField
              id="invite-email"
              label="Work email"
              type="email"
              placeholder={domain ? `name@${domain}` : 'suraj@mindroots.com'}
              value={email}
              error={error}
              onChange={(e) => {
                setEmail(e.target.value)
                setError('')
              }}
            />
            <div className="space-y-1.5">
              <p className="text-sm font-medium">Role</p>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Role">
                {roles.map((r) => (
                  <Button key={r} type="button" size="sm" variant={role === r ? 'default' : 'outline'} role="radio" aria-checked={role === r} onClick={() => setRole(r)}>
                    {ROLE_LABELS[r]}
                  </Button>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Button type="button" variant="ghost" onClick={() => create(undefined, true)} disabled={saving}>
                <Link2 /> Create a link instead
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? 'Creating…' : 'Create invite'}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

function MessageButton({ person }: { person: Person }) {
  const navigate = useNavigate()
  const open = async () => {
    try {
      navigate(`/app/chat/${await openDirectChat(person.userId)}`)
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Couldn’t open the chat.'))
    }
  }
  return (
    <Button variant="ghost" size="icon" onClick={open} aria-label={`Message ${person.name}`} title={`Message ${person.name}`}>
      <MessageSquare />
    </Button>
  )
}

export default function Members() {
  const { me } = useAuth()
  const [members, setMembers] = useState<Person[] | null>(null)
  const [invites, setInvites] = useState<PendingInvite[]>([])
  const [inviting, setInviting] = useState(false)
  const isAdmin = !!me?.role && ADMIN_ROLES.includes(me.role)
  const isOwner = me?.role === 'OWNER'

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<{ members: Person[] }>('/members')
      setMembers(data.members)
      if (isAdmin) setInvites((await api.get<{ invitations: PendingInvite[] }>('/invitations')).data.invitations)
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not load members.'))
      setMembers([])
    }
  }, [isAdmin])

  useEffect(() => {
    void load()
  }, [load])

  const canChange = (target: OrganizationRole) => isOwner || (me?.role === 'ADMIN' && (target === 'MANAGER' || target === 'MEMBER'))

  const update = async (person: Person, body: { role?: OrganizationRole; isActive?: boolean }, done: string) => {
    try {
      await api.patch(`/members/${person.userId}`, body)
      toast.success(done)
      void load()
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not update this member.'))
    }
  }

  const revoke = async (id: string) => {
    try {
      await api.delete(`/invitations/${id}`)
      setInvites((list) => list.filter((i) => i.id !== id))
      toast.success('Invite revoked')
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not revoke the invite.'))
    }
  }

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="People"
        subtitle={`Everyone in ${me?.organization?.name ?? 'your workspace'}. Pimon can only schedule with people who are here.`}
        actions={
          isAdmin && (
            <Button size="lg" onClick={() => setInviting(true)}>
              <UserPlus /> Invite people
            </Button>
          )
        }
      />

      {members === null ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-14 rounded-lg" />
          ))}
        </div>
      ) : (
        <ul className="bento divide-y-2 divide-border bg-card px-4">
          {members.map((person) => {
            const role = person.role as OrganizationRole
            const you = person.userId === me?.user.id
            const editable = isAdmin && !you && canChange(role)
            return (
              <PersonRow
                key={person.userId}
                person={person}
                you={you}
                badge={you ? null : <MessageButton person={person} />}
                actions={
                  editable ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
                        {ROLE_LABELS[role]} <ChevronDown />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-44">
                        {ROLE_OPTIONS.filter((r) => r !== role && canChange(r)).map((r) => (
                          <DropdownMenuItem key={r} onClick={() => update(person, { role: r }, `${person.name} is now ${ROLE_LABELS[r]}`)}>
                            Make {ROLE_LABELS[r]}
                          </DropdownMenuItem>
                        ))}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem variant="destructive" onClick={() => update(person, { isActive: false }, `${person.name} was removed`)}>
                          Remove from workspace
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : (
                    <span className="w-20 text-right text-xs font-bold text-muted-foreground">{ROLE_LABELS[role]}</span>
                  )
                }
              />
            )
          })}
        </ul>
      )}

      {isAdmin && invites.length > 0 && (
        <section className="mt-10">
          <h2 className="text-lg font-semibold">Pending invites</h2>
          <ul className="bento mt-3 divide-y-2 divide-border bg-card px-4">
            {invites.map((invite) => (
              <li key={invite.id} className="flex items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{invite.email ?? 'Invite link (anyone)'}</p>
                  <p className="text-xs text-muted-foreground">
                    {ROLE_LABELS[invite.role]}, expires {new Date(invite.expiresAt).toLocaleDateString()}
                  </p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => revoke(invite.id)}>
                  <X /> Revoke
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <InviteDialog open={inviting} onOpenChange={setInviting} onCreated={load} isOwner={isOwner} domain={me?.organization?.emailDomain ?? null} />
    </div>
  )
}
