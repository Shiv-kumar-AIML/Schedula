import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Plus, Users } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { apiErrorMessage } from '@/lib/utils'
import { useAuth } from '@/contexts/AuthContext'
import { MANAGER_ROLES } from '@/types/auth'
import type { TeamSummary } from '@/types/team'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import PageHeader from '@/components/shared/PageHeader'
import FormField from '@/components/shared/FormField'

function CreateTeamDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (open: boolean) => void; onCreated: () => void }) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim()) return setError('Team name is required')
    setSaving(true)
    try {
      await api.post('/teams', { name: name.trim(), description: description.trim() || null })
      toast.success('Team created')
      setName('')
      setDescription('')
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
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New team</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <FormField id="team-name" label="Name" value={name} maxLength={80} error={error} onChange={(e) => { setName(e.target.value); setError('') }} />
          <FormField id="team-description" label="Description (optional)" value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
          <DialogFooter>
            <Button type="submit" disabled={saving}>{saving ? 'Creating…' : 'Create team'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export default function Teams() {
  const { me } = useAuth()
  const [teams, setTeams] = useState<TeamSummary[] | null>(null)
  const [creating, setCreating] = useState(false)
  const canManage = !!me && MANAGER_ROLES.includes(me.role)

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

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Teams"
        subtitle="The groups Pimon uses when you say “my team”."
        actions={canManage && <Button onClick={() => setCreating(true)}><Plus /> New team</Button>}
      />

      {teams === null ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-28 rounded-xl" />)}
        </div>
      ) : teams.length === 0 ? (
        <div className="flex flex-col items-center rounded-xl border border-dashed bg-card px-6 py-16 text-center">
          <Users className="mb-3 size-8 text-muted-foreground" />
          <p className="font-medium">No teams yet</p>
          <p className="mt-1 text-sm text-muted-foreground">{canManage ? 'Create your first team to start organizing people.' : 'An admin or manager can create teams.'}</p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {teams.map((team) => (
            <div key={team.id} className="rounded-xl border bg-card p-5">
              <h2 className="font-semibold">{team.name}</h2>
              {team.description && <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{team.description}</p>}
              <p className="mt-4 text-xs text-muted-foreground">
                {team.memberCount} {team.memberCount === 1 ? 'member' : 'members'}
                {team.leads.length > 0 && ` · Lead: ${team.leads.map((l) => l.name).join(', ')}`}
              </p>
            </div>
          ))}
        </div>
      )}

      <CreateTeamDialog open={creating} onOpenChange={setCreating} onCreated={load} />
    </div>
  )
}
