import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Plus, Users } from 'lucide-react'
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

function TeamCard({ team }: { team: TeamSummary }) {
  return (
    <Link
      to={`/app/teams/${team.id}`}
      className="flex flex-col rounded-xl border bg-card/60 p-5 transition-colors hover:border-violet/50"
    >
      <div className="flex items-start justify-between gap-3">
        <h2 className="font-semibold">{team.name}</h2>
        {team.myRole && <span className="shrink-0 text-xs text-violet">{team.myRole === 'LEAD' ? 'You lead' : 'You’re in'}</span>}
      </div>
      {team.description && <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{team.description}</p>}
      <div className="mt-auto flex items-center gap-2 pt-5">
        <div className="flex -space-x-2">
          {team.leads.slice(0, 3).map((lead) => (
            <PersonAvatar key={lead.userId} person={lead} className="size-6 ring-2 ring-card" />
          ))}
        </div>
        <span className="text-xs text-muted-foreground">
          {team.memberCount} {team.memberCount === 1 ? 'person' : 'people'}
        </span>
      </div>
    </Link>
  )
}

export default function Teams() {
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
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Teams"
        subtitle="Small groups inside your workspace. One person can be in many. Pimon uses them when you say “my team”."
        actions={
          <Button size="lg" onClick={() => setCreating(true)}>
            <Plus /> New team
          </Button>
        }
      />

      {teams === null ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-32 rounded-xl" />
          ))}
        </div>
      ) : teams.length === 0 ? (
        <div className="flex flex-col items-center rounded-xl border border-dashed bg-card/40 px-6 py-16 text-center">
          <Users className="mb-3 size-8 text-muted-foreground" />
          <p className="font-medium">No teams yet</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">Create one for each group you work with, like Dev Team, Design or Interview Panel.</p>
          <Button className="mt-5" onClick={() => setCreating(true)}>
            <Plus /> New team
          </Button>
        </div>
      ) : (
        <div className="space-y-10">
          {mine.length > 0 && (
            <section>
              <h2 className="mb-3 text-sm font-medium text-muted-foreground">Your teams</h2>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {mine.map((team) => (
                  <TeamCard key={team.id} team={team} />
                ))}
              </div>
            </section>
          )}
          {others.length > 0 && (
            <section>
              <h2 className="mb-3 text-sm font-medium text-muted-foreground">Other teams in the workspace</h2>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {others.map((team) => (
                  <TeamCard key={team.id} team={team} />
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      <CreateTeamDialog open={creating} onOpenChange={setCreating} onCreated={load} />
    </div>
  )
}
