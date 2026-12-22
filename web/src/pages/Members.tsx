import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Check, ChevronDown, Copy, Link2, MessageSquare, Search, UserPlus, X } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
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
import { CalendarStatus, PersonAvatar } from '@/components/people/PersonRow'
import { Input } from '@/components/ui/input'
import { openDirectChat } from '@/lib/openChat'

interface PendingInvite {
  id: string
  email: string | null
  role: OrganizationRole
  expiresAt: string
}

const ROLE_OPTIONS: OrganizationRole[] = ['OWNER', 'ADMIN', 'HR', 'MANAGER', 'MEMBER']
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// The invite form: used inline at the bottom of the page and in the header's dialog.
function InviteForm({
  onCreated,
  isOwner,
  domain,
  compact = false,
}: {
  onCreated: () => void
  isOwner: boolean
  // The company domain everyone must be on (null = legacy workspace, any email).
  domain: string | null
  compact?: boolean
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

  const roles = (isOwner ? ['ADMIN', 'HR', 'MANAGER', 'MEMBER'] : ['HR', 'MANAGER', 'MEMBER']) as OrganizationRole[]

  if (link) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {link.email
            ? `Send this link to ${link.email}. It only works for that address.`
            : domain
              ? `Anyone with an @${domain} email can use this link for 7 days.`
              : 'Anyone with this link can join for 7 days.'}{' '}
          It’s shown only once.
        </p>
        <div className="flex items-center gap-2 rounded-lg border border-edge bg-muted p-2">
          <code className="min-w-0 flex-1 truncate text-xs">{link.url}</code>
          <Button size="sm" variant={copied ? 'secondary' : 'default'} onClick={copy}>
            {copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
        <Button variant="outline" className="w-full" onClick={reset}>
          Invite someone else
        </Button>
      </div>
    )
  }

  return (
    <form onSubmit={create} className={compact ? 'space-y-3' : 'space-y-4'} noValidate>
      <FormField
        id={compact ? 'invite-email-inline' : 'invite-email'}
        label="Work email"
        type="email"
        placeholder={domain ? `name@${domain}` : 'name@company.com'}
        value={email}
        error={error}
        onChange={(e) => {
          setEmail(e.target.value)
          setError('')
        }}
      />
      <div className="space-y-1.5">
        {!compact && <p className="text-sm font-medium">Role</p>}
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
  )
}

function InviteDialog({
  open,
  onOpenChange,
  ...form
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  onCreated: () => void
  isOwner: boolean
  domain: string | null
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Invite people</DialogTitle>
          {form.domain && <p className="text-sm text-muted-foreground">Only people with an @{form.domain} email can join.</p>}
        </DialogHeader>
        {/* Remounts on every open, so it always starts empty. */}
        {open && <InviteForm {...form} />}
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

type Member = Person & { teams?: { id: string; name: string }[] }
type RoleFilter = 'ALL' | OrganizationRole

/**
 * Workspace access: roles, deactivating people and plain invite links. Shown as the People
 * page's "Access" tab (embedded) — the directory and org chart are the other tabs.
 */
export default function Members({ embedded = false }: { embedded?: boolean }) {
  const { me } = useAuth()
  const [members, setMembers] = useState<Member[] | null>(null)
  const [invites, setInvites] = useState<PendingInvite[]>([])
  const [inviting, setInviting] = useState(false)
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('ALL')
  const isAdmin = !!me?.role && ADMIN_ROLES.includes(me.role)
  const isOwner = me?.role === 'OWNER'
  const domain = me?.organization?.emailDomain ?? null

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<{ members: Member[] }>('/members', { params: { withTeams: 'true' } })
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

  const canChange = (target: OrganizationRole) => isOwner || (me?.role === 'ADMIN' && (target === 'HR' || target === 'MANAGER' || target === 'MEMBER'))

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

  const counts = useMemo(() => {
    const c: Record<RoleFilter, number> = { ALL: 0, OWNER: 0, ADMIN: 0, HR: 0, MANAGER: 0, MEMBER: 0 }
    for (const m of members ?? []) {
      c.ALL += 1
      c[m.role as OrganizationRole] += 1
    }
    return c
  }, [members])

  const q = query.trim().toLowerCase()
  const shown = (members ?? []).filter(
    (m) => (roleFilter === 'ALL' || m.role === roleFilter) && (!q || m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q)),
  )
  const filters: RoleFilter[] = ['ALL', ...ROLE_OPTIONS.filter((r) => counts[r] > 0)]

  const roleCell = (person: Member) => {
    const role = person.role as OrganizationRole
    const you = person.userId === me?.user.id
    if (isAdmin && !you && canChange(role)) {
      return (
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
      )
    }
    return role === 'OWNER' || role === 'ADMIN' ? (
      <span className="rounded-full bg-brand-soft px-2 py-0.5 text-xs font-bold text-brand-text">{ROLE_LABELS[role]}</span>
    ) : (
      <span className="text-sm">{ROLE_LABELS[role]}</span>
    )
  }

  return (
    <div className={embedded ? '' : 'mx-auto max-w-6xl'}>
      {embedded ? (
        isAdmin && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">Roles, removing access and plain invite links. To add a new hire with their job and teams, use Add employee.</p>
            <Button variant="outline" onClick={() => setInviting(true)}>
              <UserPlus /> Invite by link
            </Button>
          </div>
        )
      ) : (
      <PageHeader
        title="People"
        subtitle={
          members
            ? `${members.length} ${members.length === 1 ? 'person' : 'people'} in ${me?.organization?.name ?? 'your workspace'}. Pimon can only schedule with people who are here.`
            : `Everyone in ${me?.organization?.name ?? 'your workspace'}.`
        }
        actions={
          isAdmin && (
            <Button size="lg" onClick={() => setInviting(true)}>
              <UserPlus /> Invite people
            </Button>
          )
        }
      />
      )}

      <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Search people</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or email" className="h-10 pl-9" />
        </label>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Filter by role">
          {filters.map((f) => (
            <Button key={f} size="sm" variant={roleFilter === f ? 'default' : 'outline'} role="radio" aria-checked={roleFilter === f} onClick={() => setRoleFilter(f)}>
              {f === 'ALL' ? 'All' : ROLE_LABELS[f]} <span className="tabular-nums opacity-70">{counts[f]}</span>
            </Button>
          ))}
        </div>
      </div>

      {members === null ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-14 rounded-lg" />
          ))}
        </div>
      ) : (
        <div className="panel overflow-hidden">
          {/* Column heads: wide screens only; on a phone each person is a stacked row. */}
          <div className="hidden grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_8rem_10rem_2.5rem] items-center gap-4 border-b border-border bg-muted/50 px-4 py-2.5 text-[11px] font-bold tracking-wider text-muted-foreground uppercase lg:grid">
            <span>Name</span>
            <span>Teams</span>
            <span>Role</span>
            <span>Calendar</span>
            <span className="sr-only">Message</span>
          </div>
          {shown.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">Nobody matches “{query}”.</p>
          ) : (
            <ul className="divide-y divide-border">
              {shown.map((person) => {
                const you = person.userId === me?.user.id
                return (
                  <li key={person.userId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_8rem_10rem_2.5rem]">
                    <div className="flex min-w-0 items-center gap-3">
                      <PersonAvatar person={person} />
                      <div className="min-w-0">
                        <p className="truncate font-semibold">
                          {person.name}
                          {you && <span className="ml-1.5 text-xs font-normal text-muted-foreground">(you)</span>}
                        </p>
                        <p className="truncate text-sm text-muted-foreground">{person.email}</p>
                      </div>
                    </div>
                    <div className="col-span-2 row-start-2 min-w-0 text-sm lg:col-span-1 lg:row-start-auto">
                      {person.teams?.length ? (
                        <span className="line-clamp-2">
                          {person.teams.map((t, i) => (
                            <span key={t.id}>
                              {i > 0 && ', '}
                              <Link to={`/app/teams/${t.id}`} className="hover:text-brand-text hover:underline">
                                {t.name}
                              </Link>
                            </span>
                          ))}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">No team yet</span>
                      )}
                    </div>
                    <div className="col-start-2 row-start-1 justify-self-end lg:col-start-auto lg:row-start-auto lg:justify-self-start">{roleCell(person)}</div>
                    <div className="hidden lg:block">
                      <CalendarStatus connected={person.calendarConnected} />
                    </div>
                    <div className="hidden lg:block">{!you && <MessageButton person={person} />}</div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}

      {isAdmin && (
        <div className="mt-6 grid gap-5 md:grid-cols-2">
          <section className="panel p-4" aria-label="Pending invites">
            <h2 className="mb-3 text-xs font-bold tracking-wider text-muted-foreground uppercase">Pending invites · {invites.length}</h2>
            {invites.length === 0 ? (
              <p className="text-sm text-muted-foreground">No open invites. People you invite show here until they join.</p>
            ) : (
              <ul className="divide-y divide-border">
                {invites.map((invite) => (
                  <li key={invite.id} className="flex items-center gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">
                        {invite.email ?? 'Invite link (anyone)'} · {ROLE_LABELS[invite.role]}
                      </p>
                      <p className="text-xs text-muted-foreground">Expires {new Date(invite.expiresAt).toLocaleDateString([], { day: 'numeric', month: 'short' })}</p>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => revoke(invite.id)}>
                      <X /> Revoke
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="panel p-4" aria-label="Invite people">
            <h2 className="mb-3 text-xs font-bold tracking-wider text-muted-foreground uppercase">Invite people</h2>
            <InviteForm compact onCreated={load} isOwner={isOwner} domain={domain} />
            <p className="mt-3 text-xs text-muted-foreground">{domain ? `Only @${domain} emails can join. ` : ''}An invite link works for 7 days.</p>
          </section>
        </div>
      )}

      <InviteDialog open={inviting} onOpenChange={setInviting} onCreated={load} isOwner={isOwner} domain={domain} />
    </div>
  )
}
