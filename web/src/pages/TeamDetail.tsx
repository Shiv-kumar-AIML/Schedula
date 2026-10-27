import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, MoreHorizontal, Pencil, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { apiErrorMessage } from '@/lib/utils'
import { useAuth } from '@/contexts/AuthContext'
import type { Person, TeamDetail as Team } from '@/types/team'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import FormField from '@/components/shared/FormField'
import PeoplePicker from '@/components/people/PeoplePicker'
import PersonRow from '@/components/people/PersonRow'

function AddMembersDialog({ team, open, onOpenChange, onAdded }: { team: Team; open: boolean; onOpenChange: (o: boolean) => void; onAdded: (t: Team) => void }) {
  const [selected, setSelected] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  const add = async () => {
    setSaving(true)
    try {
      const { data } = await api.post<{ team: Team; added: number }>(`/teams/${team.id}/members`, { userIds: selected })
      toast.success(`${data.added} ${data.added === 1 ? 'person' : 'people'} added to ${team.name}`)
      setSelected([])
      onOpenChange(false)
      onAdded(data.team)
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not add people.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add people to {team.name}</DialogTitle>
        </DialogHeader>
        {open && <PeoplePicker selected={selected} onChange={setSelected} exclude={team.members.map((m) => m.userId)} />}
        <DialogFooter>
          <Button onClick={add} disabled={!selected.length || saving}>
            {saving ? 'Adding…' : `Add ${selected.length || ''}`.trim()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function EditTeamDialog({ team, open, onOpenChange, onSaved }: { team: Team; open: boolean; onOpenChange: (o: boolean) => void; onSaved: (t: Team) => void }) {
  const [name, setName] = useState(team.name)
  const [description, setDescription] = useState(team.description ?? '')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim()) return setError('Team name is required')
    setSaving(true)
    try {
      const { data } = await api.patch<{ team: Team }>(`/teams/${team.id}`, { name: name.trim(), description: description.trim() || null })
      toast.success('Team updated')
      onOpenChange(false)
      onSaved(data.team)
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not update the team.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit team</DialogTitle>
        </DialogHeader>
        <form onSubmit={save} className="space-y-4" noValidate>
          <FormField id="edit-team-name" label="Name" value={name} maxLength={80} error={error} onChange={(e) => { setName(e.target.value); setError('') }} />
          <FormField id="edit-team-description" label="What’s it for?" value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
          <DialogFooter>
            <Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export default function TeamDetail() {
  const { id = '' } = useParams()
  const { me } = useAuth()
  const navigate = useNavigate()
  const [team, setTeam] = useState<Team | null>(null)
  const [canManage, setCanManage] = useState(false)
  const [notFound, setNotFound] = useState(false)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState(false)

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<{ team: Team; canManage: boolean }>(`/teams/${encodeURIComponent(id)}`)
      setTeam(data.team)
      setCanManage(data.canManage)
    } catch {
      setNotFound(true)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  const myId = me?.user.id
  const iAmIn = !!team?.members.some((m) => m.userId === myId)

  const run = async (action: () => Promise<unknown>, done: string, after?: () => void) => {
    try {
      await action()
      toast.success(done)
      after ? after() : void load()
    } catch (err) {
      toast.error(apiErrorMessage(err, 'That didn’t work.'))
    }
  }

  const setRole = (person: Person, role: 'LEAD' | 'MEMBER') =>
    run(() => api.patch(`/teams/${id}/members/${person.userId}`, { role }), role === 'LEAD' ? `${person.name} now leads this team` : `${person.name} is no longer a lead`)
  const remove = (person: Person) => run(() => api.delete(`/teams/${id}/members/${person.userId}`), `${person.name} removed from ${team?.name}`)
  const leave = () => run(() => api.delete(`/teams/${id}/members/${myId}`), `You left ${team?.name}`, () => navigate('/app/teams'))
  const deleteTeam = () => {
    if (!window.confirm(`Delete ${team?.name}? People stay in the workspace.`)) return
    void run(() => api.delete(`/teams/${id}`), `${team?.name} deleted`, () => navigate('/app/teams'))
  }

  if (notFound) {
    return (
      <div className="mx-auto max-w-3xl py-16 text-center">
        <p className="font-medium">Team not found</p>
        <Link to="/app/teams" className="mt-2 inline-block text-sm text-violet hover:underline">Back to teams</Link>
      </div>
    )
  }

  if (!team) {
    return (
      <div className="mx-auto max-w-3xl space-y-3">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="h-48 rounded-xl" />
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-3xl">
      <Link to="/app/teams" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Teams
      </Link>

      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">{team.name}</h1>
          {team.description && <p className="mt-1 text-muted-foreground">{team.description}</p>}
          <p className="mt-2 text-sm text-muted-foreground">
            {team.members.length} {team.members.length === 1 ? 'person' : 'people'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canManage && (
            <Button onClick={() => setAdding(true)}>
              <UserPlus /> Add people
            </Button>
          )}
          {(canManage || iAmIn) && (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" size="icon-lg" aria-label="Team options" />}>
                <MoreHorizontal />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                {canManage && (
                  <DropdownMenuItem onClick={() => setEditing(true)}>
                    <Pencil /> Edit team
                  </DropdownMenuItem>
                )}
                {iAmIn && <DropdownMenuItem onClick={leave}>Leave team</DropdownMenuItem>}
                {canManage && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={deleteTeam}>
                      Delete team
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      <ul className="divide-y divide-border/70 rounded-xl border bg-card/60 px-4">
        {team.members.map((person) => (
          <PersonRow
            key={person.userId}
            person={person}
            you={person.userId === myId}
            badge={person.role === 'LEAD' ? <span className="text-xs text-violet">Lead</span> : null}
            actions={
              canManage && person.userId !== myId ? (
                <DropdownMenu>
                  <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={`Options for ${person.name}`} />}>
                    <MoreHorizontal />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-44">
                    {person.role === 'LEAD' ? (
                      <DropdownMenuItem onClick={() => setRole(person, 'MEMBER')}>Remove as lead</DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem onClick={() => setRole(person, 'LEAD')}>Make lead</DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={() => remove(person)}>
                      Remove from team
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null
            }
          />
        ))}
      </ul>

      <AddMembersDialog team={team} open={adding} onOpenChange={setAdding} onAdded={setTeam} />
      {editing && <EditTeamDialog team={team} open={editing} onOpenChange={setEditing} onSaved={setTeam} />}
    </div>
  )
}
