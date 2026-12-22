import { useEffect, useMemo, useState, type FormEvent } from 'react'
import api from '@/lib/api'
import { todayDay } from '@/lib/employees'
import { apiErrorMessage, cn } from '@/lib/utils'
import { PRIORITY_LABELS, type AssignablePerson, type Task, type TaskPriority } from '@/types/task'
import type { TeamSummary } from '@/types/team'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import FormField from '@/components/shared/FormField'

const PRIORITIES: TaskPriority[] = ['LOW', 'MEDIUM', 'HIGH', 'URGENT']

/**
 * Give someone a task (or yourself). The person picker lists only who you may assign to — the
 * API decides (yourself, your direct reports, teams you lead; everyone for managers).
 * Mount it only while open, so it starts blank.
 */
export default function NewTaskDialog({ onOpenChange, onCreated, defaultAssignee }: { onOpenChange: (open: boolean) => void; onCreated: (task: Task) => void; defaultAssignee?: string }) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [assignee, setAssignee] = useState(defaultAssignee ?? '')
  const [teamId, setTeamId] = useState('')
  const [dueOn, setDueOn] = useState('')
  const [priority, setPriority] = useState<TaskPriority>('MEDIUM')
  const [errors, setErrors] = useState<{ title?: string; assignee?: string; dueOn?: string }>({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [people, setPeople] = useState<AssignablePerson[] | null>(null)
  const [teams, setTeams] = useState<TeamSummary[]>([])

  useEffect(() => {
    let live = true
    Promise.all([api.get<{ people: AssignablePerson[] }>('/tasks/assignable'), api.get<{ teams: TeamSummary[] }>('/teams?mine=true')])
      .then(([p, t]) => {
        if (!live) return
        setPeople(p.data.people)
        setTeams(t.data.teams)
        setAssignee((a) => a || p.data.people.find((x) => x.isYou)?.userId || '')
      })
      .catch((err) => live && setFormError(apiErrorMessage(err, 'Could not load the form.')))
    return () => {
      live = false
    }
  }, [])

  const onlyYou = people?.length === 1 && people[0]!.isYou
  const sorted = useMemo(() => [...(people ?? [])].sort((a, b) => Number(b.isYou) - Number(a.isYou) || a.name.localeCompare(b.name)), [people])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const e: typeof errors = {}
    if (!title.trim()) e.title = 'Give the task a title.'
    if (!assignee) e.assignee = 'Pick who it’s for.'
    if (dueOn && dueOn < todayDay()) e.dueOn = 'Pick today or a later day.'
    setErrors(e)
    if (Object.values(e).some(Boolean)) return
    setSaving(true)
    try {
      const { data } = await api.post<{ task: Task }>('/tasks', {
        title: title.trim(),
        description: description.trim() || null,
        assigneeUserId: assignee,
        teamId: teamId || null,
        dueOn: dueOn || null,
        priority,
      })
      onCreated(data.task)
      onOpenChange(false)
    } catch (err) {
      setFormError(apiErrorMessage(err, 'Could not create the task.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New task</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-4">
          <FormField id="task-title" label="What needs doing" placeholder="e.g. Q4 report" autoFocus value={title} error={errors.title} onChange={(e) => (setTitle(e.target.value), setErrors((x) => ({ ...x, title: undefined })))} />
          <div className="space-y-1.5">
            <Label htmlFor="task-for">For</Label>
            <NativeSelect id="task-for" value={assignee} aria-invalid={!!errors.assignee} onChange={(e) => (setAssignee(e.target.value), setErrors((x) => ({ ...x, assignee: undefined })))}>
              {!assignee && <NativeSelectOption value="">Pick someone</NativeSelectOption>}
              {sorted.map((p) => (
                <NativeSelectOption key={p.userId} value={p.userId}>
                  {p.isYou ? `${p.name} (you)` : p.name}
                  {p.designation ? ` — ${p.designation}` : ''}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {errors.assignee ? (
              <p className="text-xs text-destructive">{errors.assignee}</p>
            ) : (
              onlyYou && <p className="text-xs text-muted-foreground">You can give tasks to your direct reports and the teams you lead. Right now that’s just you.</p>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField id="task-due" label="Due (optional)" type="date" min={todayDay()} value={dueOn} error={errors.dueOn} onChange={(e) => (setDueOn(e.target.value), setErrors((x) => ({ ...x, dueOn: undefined })))} />
            <div className="space-y-1.5">
              <Label htmlFor="task-team">Team (optional)</Label>
              <NativeSelect id="task-team" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
                <NativeSelectOption value="">No team</NativeSelectOption>
                {teams.map((t) => (
                  <NativeSelectOption key={t.id} value={t.id}>
                    {t.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Priority</Label>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Priority">
              {PRIORITIES.map((p) => (
                <button
                  key={p}
                  type="button"
                  role="radio"
                  aria-checked={priority === p}
                  onClick={() => setPriority(p)}
                  className={cn('min-h-9 rounded-lg border px-3 text-sm font-medium', priority === p ? 'border-transparent bg-brand-soft text-brand-text' : 'border-edge bg-card hover:bg-muted')}
                >
                  {PRIORITY_LABELS[p]}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="task-notes">Notes (optional)</Label>
            <Textarea id="task-notes" rows={3} value={description} placeholder="Anything they need to know" onChange={(e) => setDescription(e.target.value)} />
          </div>
          {formError && <p className="text-sm font-medium text-destructive">{formError}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !people}>
              {saving ? 'Creating…' : assignee && people?.find((p) => p.userId === assignee && !p.isYou) ? 'Give task' : 'Add task'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
