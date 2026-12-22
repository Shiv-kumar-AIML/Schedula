import { useCallback, useEffect, useState, type FormEvent, type MouseEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { MessagesSquare, Plus, Users } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { apiErrorMessage } from '@/lib/utils'
import type { TeamSummary } from '@/types/team'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import PageHeader from '@/components/shared/PageHeader'
import FormField from '@/components/shared/FormField'
import PeoplePicker from '@/components/people/PeoplePicker'
import { PersonAvatar } from '@/components/people/PersonRow'
import { TeamGlyph } from '@/components/chat/ChatAvatar'
import { teamChannelId } from '@/lib/openChat'
import { usePageTitle } from '@/hooks/usePageTitle'
import { useAuth } from '@/contexts/AuthContext'
import { MANAGER_ROLES } from '@/types/auth'

function CreateTeamDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (open: boolean) => void; onCreated: () => void }) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [memberIds, setMemberIds] = useState<string[]>([])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim()) return setError('Team name is required')
    setSaving(true)
    try {
      await api.post('/teams', { name: name.trim(), description: description.trim() || null, memberIds })
      toast.success(`${name.trim()} created`)
      setName('')
      setDescription('')
      setMemberIds([])
      onOpenChange(false)
      onCreated()
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not create the team.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New team</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <FormField
            id="team-name"
            label="Name"
            placeholder="Dev Team"
            value={name}
            maxLength={80}
            error={error}
            onChange={(e) => {
              setName(e.target.value)
              setError('')
            }}
          />
          <FormField id="team-description" label="What’s it for? (optional)" value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
          <div className="space-y-1.5">
            <p className="text-sm font-medium">
              Add people <span className="font-normal text-muted-foreground">{memberIds.length ? `(${memberIds.length} selected)` : '(you can do this later)'}</span>
            </p>
            {open && <PeoplePicker selected={memberIds} onChange={setMemberIds} />}
          </div>
          <DialogFooter>
            <Button type="submit" disabled={saving}>
              {saving ? 'Creating…' : 'Create team'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

const TILES = ['tile-1', 'tile-2', 'tile-3'] as const

// Teams you're not in: a compact list (design 07). Leads add people, so it opens the team.
function OtherTeamRow({ team }: { team: TeamSummary }) {
  return (
    <li>
      <Link to={`/app/teams/${team.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-muted/60">
        <TeamGlyph seed={team.id} name={team.name} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{team.name}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {team.memberCount} {team.memberCount === 1 ? 'person' : 'people'}
            {team.leads[0] && ` · Lead: ${team.leads.map((l) => l.name).join(', ')}`}
          </span>
        </span>
        <span className="hidden max-w-xs truncate text-sm text-muted-foreground md:block">{team.description}</span>
        <span className="shrink-0 rounded-[10px] border border-edge bg-card px-3 py-1 text-xs font-bold">View</span>
      </Link>
    </li>
  )
}

function TeamCard({ team, index }: { team: TeamSummary; index: number }) {
  const navigate = useNavigate()
  const openChannel = async (event: MouseEvent) => {
    event.preventDefault()
    const id = await teamChannelId(team.id).catch(() => null)
    if (id) navigate(`/app/chat/${id}`)
    else toast.error('Couldn’t open the team’s channel.')
  }
  return (
    <Link to={`/app/teams/${team.id}`} className={`${TILES[index % TILES.length]} bento bento-press flex flex-col p-4`}>
      <div className="flex items-start gap-3">
        <TeamGlyph seed={team.id} name={team.name} size="lg" />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-bold">{team.name}</h2>
          <p className="text-xs text-muted-foreground">
            {team.myRole === 'LEAD' ? 'You lead it' : team.leads[0] ? `${team.leads[0].name.split(' ')[0]} leads` : 'No lead yet'}
          </p>
        </div>
        {team.myRole && (
          <span className="shrink-0 rounded-full border border-edge bg-card px-2 py-0.5 text-[11px] font-bold">{team.myRole === 'LEAD' ? 'Lead' : 'Member'}</span>
        )}
      </div>
      <p className="mt-3 line-clamp-2 min-h-10 text-sm text-muted-foreground">{team.description || 'No description yet.'}</p>
      <div className="mt-4 flex items-center justify-between gap-2 border-t border-edge/40 pt-3">
        <div className="flex items-center gap-2">
          <div className="flex -space-x-2">
            {(team.preview ?? team.leads).slice(0, 4).map((person) => (
              <PersonAvatar key={person.userId} person={person} className="size-7 ring-2 ring-card" />
            ))}
          </div>
          <span className="text-xs text-muted-foreground">
            {team.memberCount} {team.memberCount === 1 ? 'person' : 'people'}
          </span>
        </div>
        {team.myRole && (
          <Button variant="outline" size="sm" onClick={openChannel}>
            <MessagesSquare /> Open channel
          </Button>
        )}
      </div>
    </Link>
  )
}

export default function Teams() {
  usePageTitle('Teams')
  const { me } = useAuth()
  // Managers, HR, admins and the owner create teams; a regular member is added to them (D38).
  const canCreate = !!me?.role && MANAGER_ROLES.includes(me.role)
  const [teams, setTeams] = useState<TeamSummary[] | null>(null)
  const [creating, setCreating] = useState(false)

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<{ teams: TeamSummary[] }>('/teams')
      setTeams(data.teams)
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not load teams.'))
      setTeams([])
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const mine = teams?.filter((t) => t.myRole) ?? []
  const others = teams?.filter((t) => !t.myRole) ?? []

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="Teams"
        subtitle="Small groups inside your workspace. One person can be in many. Pimon uses them when you say “my team”."
        actions={
          canCreate && (
            <Button size="lg" onClick={() => setCreating(true)}>
              <Plus /> New team
            </Button>
          )
        }
      />

      {teams === null ? (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-44 rounded-xl" />
          ))}
        </div>
      ) : teams.length === 0 ? (
        <div className="tile-1 bento flex flex-col items-center px-6 py-16 text-center">
          <Users className="mb-3 size-8 text-brand-text" />
          <p className="text-lg font-bold">No teams yet</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            {canCreate ? 'Create one for each group you work with, like Dev Team, Design or Interview Panel.' : 'Your manager or HR adds you to your teams. They’ll show up here.'}
          </p>
          {canCreate && (
            <Button className="mt-5" onClick={() => setCreating(true)}>
              <Plus /> New team
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-10">
          {mine.length > 0 && (
            <section>
              <h2 className="mb-3 text-xs font-bold tracking-wider text-muted-foreground uppercase">Your teams</h2>
              <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {mine.map((team, i) => (
                  <TeamCard key={team.id} team={team} index={i} />
                ))}
              </div>
            </section>
          )}
          {others.length > 0 && (
            <section>
              <h2 className="mb-3 text-xs font-bold tracking-wider text-muted-foreground uppercase">Other teams in the workspace</h2>
              <ul className="panel divide-y divide-border overflow-hidden">
                {others.map((team) => (
                  <OtherTeamRow key={team.id} team={team} />
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      <CreateTeamDialog open={creating} onOpenChange={setCreating} onCreated={load} />
    </div>
  )
}
