import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, CalendarDays, MessagesSquare, MoreHorizontal, Pencil, Sparkles, UserPlus } from 'lucide-react'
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
import { teamChannelId } from '@/lib/openChat'
import { TeamGlyph } from '@/components/chat/ChatAvatar'
import Composer from '@/components/pimon/Composer'
import { usePimonStore } from '@/store/usePimonStore'
import type { CalendarEvent, EventsResult } from '@/types/calendar'
import { addDays, formatDay, todayIn, zonedParts } from '@/lib/zonedDate'
import { timeText } from '@/components/calendar/eventKinds'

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

// Your own upcoming meetings (next 7 days) that include someone from this team. Only YOUR
// calendar is readable, so this never shows a colleague's events.
function ComingUp({ team, myId, timeZone }: { team: Team; myId?: string; timeZone: string }) {
  const [events, setEvents] = useState<{ list: CalendarEvent[]; zone: string } | null>(null)
  useEffect(() => {
    const from = todayIn(timeZone)
    const others = new Set(team.members.map((m) => m.userId).filter((id) => id !== myId))
    api
      .get<EventsResult>('/calendar/events', { params: { from, to: addDays(from, 6) } })
      .then(({ data }) => {
        const loadedAt = Date.now()
        const list = data.events
          .filter((e) => !e.allDay && new Date(e.end).getTime() > loadedAt)
          .filter((e) => e.skedula?.attendees.some((a) => others.has(a.userId)) || (e.skedula && others.has(e.skedula.organizer.userId)))
          .sort((a, b) => a.start.localeCompare(b.start))
        setEvents({ list, zone: data.timeZone })
      })
      .catch(() => setEvents({ list: [], zone: timeZone }))
  }, [team.members, myId, timeZone])

  return (
    <section className="panel p-4" aria-label="Coming up">
      <h2 className="mb-3 flex items-center gap-2 font-semibold">
        <CalendarDays className="size-3.5" /> Coming up
      </h2>
      {events === null ? (
        <Skeleton className="h-12" />
      ) : events.list.length === 0 ? (
        <p className="text-sm text-muted-foreground">No meetings with this team in the next 7 days.</p>
      ) : (
        <ul className="space-y-3">
          {events.list.slice(0, 4).map((e) => (
            <li key={e.id}>
              <p className="truncate text-sm font-bold">{e.title}</p>
              <p className="text-xs text-muted-foreground">
                {formatDay(zonedParts(new Date(e.start), events.zone).key, { weekday: 'short', day: 'numeric', month: 'short' })} · {timeText(e, events.zone)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function AskPimon({ team }: { team: Team }) {
  const navigate = useNavigate()
  const { openConversation, send } = usePimonStore()
  const [draft, setDraft] = useState('')
  const ask = async (text: string) => {
    const message = text.trim()
    if (!message) return
    await openConversation(null)
    navigate('/app/pimon')
    void send(message)
  }
  return (
    <section className="panel p-4" aria-label="Ask Pimon">
      <h2 className="mb-3 flex items-center gap-2 font-semibold">
        <Sparkles className="size-3.5" /> Ask Pimon
      </h2>
      <Composer value={draft} onChange={setDraft} onSubmit={() => ask(draft)} placeholder={`Find a time for ${team.name} this week…`} />
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => ask(`Who is on ${team.name}?`)}>
          Who’s on it?
        </Button>
        <Button variant="outline" size="sm" onClick={() => ask(`When is everyone in ${team.name} free this week?`)}>
          When are they free?
        </Button>
      </div>
    </section>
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
  const leadCount = team?.members.filter((m) => m.role === 'LEAD').length ?? 0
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
    if (!window.confirm(`Delete ${team?.name}? The people stay in the company.`)) return
    void run(() => api.delete(`/teams/${id}`), `${team?.name} deleted`, () => navigate('/app/teams'))
  }

  if (notFound) {
    return (
      <div className="mx-auto max-w-6xl py-16 text-center">
        <p className="font-medium">Team not found</p>
        <Link to="/app/teams" className="mt-2 inline-block text-sm text-brand hover:underline">Back to teams</Link>
      </div>
    )
  }

  if (!team) {
    return (
      <div className="mx-auto max-w-6xl space-y-3">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="h-48 rounded-xl" />
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-6xl">
      <Link to="/app/teams" className="mb-3 inline-flex min-h-9 items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Back to teams
      </Link>

      <header className="tile-4 bento mb-6 flex flex-wrap items-center gap-4 p-4 md:p-5">
        <TeamGlyph seed={team.id} name={team.name} size="lg" />
        {/* Wide enough that on a phone the buttons go below the name instead of squeezing it. */}
        <div className="min-w-0 flex-1 basis-56">
          <h1 className="text-2xl md:text-3xl">{team.name}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {team.description ? `${team.description} · ` : ''}
            {team.members.length} {team.members.length === 1 ? 'person' : 'people'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {iAmIn && (
            <Button
              variant="outline"
              onClick={async () => {
                const id = await teamChannelId(team.id).catch(() => null)
                if (id) navigate(`/app/chat/${id}`)
                else toast.error('Couldn’t open the team’s chat.')
              }}
            >
              <MessagesSquare /> Open chat
            </Button>
          )}
          {canManage && (
            <Button variant="outline" onClick={() => setEditing(true)}>
              <Pencil /> Edit
            </Button>
          )}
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
                {iAmIn && <DropdownMenuItem onClick={leave}>Leave team</DropdownMenuItem>}
                {canManage && (
                  <>
                    {iAmIn && <DropdownMenuSeparator />}
                    <DropdownMenuItem variant="destructive" onClick={deleteTeam}>
                      Delete team
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </header>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <section className="panel overflow-hidden" aria-label="People">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <h2 className="font-bold">People</h2>
            <span className="text-xs text-muted-foreground">
              {leadCount} {leadCount === 1 ? 'lead' : 'leads'}
            </span>
          </div>
          <ul className="divide-y divide-border px-4">
            {team.members.map((person) => (
              <PersonRow
                key={person.userId}
                person={person}
                you={person.userId === myId}
                badge={person.role === 'LEAD' ? <span className="rounded-full bg-brand-soft px-2 py-0.5 text-2xs font-bold text-brand-text">Lead</span> : null}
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
        </section>
        <div className="space-y-5">
          <ComingUp team={team} myId={myId} timeZone={me?.user.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone} />
          {iAmIn && <AskPimon team={team} />}
        </div>
      </div>

      <AddMembersDialog team={team} open={adding} onOpenChange={setAdding} onAdded={setTeam} />
      {editing && <EditTeamDialog team={team} open={editing} onOpenChange={setEditing} onSaved={setTeam} />}
    </div>
  )
}
