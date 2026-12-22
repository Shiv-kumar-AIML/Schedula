import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { CalendarDays, Check, MessageSquare, Play, RotateCcw, Users, X } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { formatDay } from '@/lib/employees'
import { apiErrorMessage, cn } from '@/lib/utils'
import { PRIORITY_LABELS, STATUS_LABELS, TASKS_CHANGED_EVENT, type Task, type TaskComment, type TaskStatus } from '@/types/task'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { PersonAvatar } from '@/components/people/PersonRow'
import { PRIORITY_TONE, dueLabel } from './taskFormat'

const ago = (iso: string) => new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** One task: its details, the status moves the viewer may make, and the conversation on it. */
export default function TaskSheet({ taskId, onClose, onChanged }: { taskId: string | null; onClose: () => void; onChanged: (task: Task) => void }) {
  const [data, setData] = useState<{ task: Task; comments: TaskComment[] } | null>(null)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [finishing, setFinishing] = useState(false)
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback((id: string) => {
    api
      .get<{ task: Task; comments: TaskComment[] }>(`/tasks/${encodeURIComponent(id)}`)
      .then((r) => (setData(r.data), setError('')))
      .catch((err) => setError(apiErrorMessage(err, 'This task isn’t available.')))
  }, [])

  useEffect(() => {
    if (!taskId) return
    let live = true
    api
      .get<{ task: Task; comments: TaskComment[] }>(`/tasks/${encodeURIComponent(taskId)}`)
      .then((r) => live && (setData(r.data), setError('')))
      .catch((err) => live && setError(apiErrorMessage(err, 'This task isn’t available.')))
    // Someone else commented or changed it: reload what's open.
    const onRemote = (e: Event) => {
      if ((e as CustomEvent<{ taskId?: string }>).detail?.taskId === taskId) load(taskId)
    }
    window.addEventListener(TASKS_CHANGED_EVENT, onRemote)
    return () => {
      live = false
      window.removeEventListener(TASKS_CHANGED_EVENT, onRemote)
    }
  }, [taskId, load])

  const task = data?.task
  const canEdit = !!task?.canEdit
  const canMove = !!task?.canUpdateStatus
  const open = task?.status === 'TODO' || task?.status === 'IN_PROGRESS'

  const move = async (status: TaskStatus, withNote?: string) => {
    if (!task) return
    setBusy(status)
    try {
      const { data: res } = await api.post<{ task: Task }>(`/tasks/${encodeURIComponent(task.id)}/status`, { status, note: withNote?.trim() || null })
      setData((d) => (d ? { ...d, task: { ...res.task, canEdit: d.task.canEdit, canUpdateStatus: d.task.canUpdateStatus } } : d))
      onChanged(res.task)
      setFinishing(false)
      setNote('')
      if (status === 'DONE') toast.success(task.mine && !task.givenByMe ? `Done. ${task.createdBy.name.split(' ')[0]} has been told.` : 'Marked done')
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not update the task.'))
    } finally {
      setBusy(null)
    }
  }

  const send = async (event: FormEvent) => {
    event.preventDefault()
    if (!task || !comment.trim()) return
    setBusy('comment')
    try {
      const { data: res } = await api.post<{ comment: TaskComment }>(`/tasks/${encodeURIComponent(task.id)}/comments`, { body: comment.trim() })
      setData((d) => (d ? { ...d, comments: [...d.comments, res.comment] } : d))
      setComment('')
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not add the comment.'))
    } finally {
      setBusy(null)
    }
  }

  const due = task ? dueLabel(task) : null

  return (
    <Sheet open={!!taskId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-[30rem] max-w-[96vw] overflow-y-auto p-5 sm:max-w-[30rem]">
        {error ? (
          <p className="pt-8 text-sm text-destructive">{error}</p>
        ) : !task ? (
          <div className="space-y-3 pt-8">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10" />)}</div>
        ) : (
          <div className="space-y-5">
            <SheetHeader className="p-0 pr-8">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={cn('rounded-md px-2 py-0.5 text-[11px] font-semibold', task.status === 'DONE' ? 'bg-mint/15 text-mint' : task.status === 'CANCELLED' ? 'bg-muted text-muted-foreground' : 'bg-brand-soft text-brand-text')}>
                  {STATUS_LABELS[task.status]}
                </span>
                {task.priority !== 'MEDIUM' && <span className={cn('rounded-md px-2 py-0.5 text-[11px] font-semibold', PRIORITY_TONE[task.priority])}>{PRIORITY_LABELS[task.priority]}</span>}
              </div>
              <SheetTitle className={cn('text-xl leading-snug', task.status === 'CANCELLED' && 'line-through')}>{task.title}</SheetTitle>
              <SheetDescription className="sr-only">Task details</SheetDescription>
            </SheetHeader>

            <dl className="space-y-2 text-sm">
              <div className="flex items-center gap-3">
                <dt className="w-20 shrink-0 text-muted-foreground">For</dt>
                <dd className="flex items-center gap-2">
                  <PersonAvatar person={task.assignee} className="size-6" /> {task.mine ? 'You' : task.assignee.name}
                </dd>
              </div>
              <div className="flex items-center gap-3">
                <dt className="w-20 shrink-0 text-muted-foreground">From</dt>
                <dd className="flex items-center gap-2">
                  <PersonAvatar person={task.createdBy} className="size-6" /> {task.givenByMe ? 'You' : task.createdBy.name}
                </dd>
              </div>
              <div className="flex items-center gap-3">
                <dt className="w-20 shrink-0 text-muted-foreground">Due</dt>
                <dd className={cn('flex items-center gap-1.5', due?.tone === 'late' && 'font-semibold text-destructive')}>
                  <CalendarDays className="size-4" /> {task.dueOn ? `${formatDay(task.dueOn)}${due && due.tone !== 'plain' ? ` · ${due.text}` : ''}` : 'No due date'}
                </dd>
              </div>
              {task.team && (
                <div className="flex items-center gap-3">
                  <dt className="w-20 shrink-0 text-muted-foreground">Team</dt>
                  <dd className="flex items-center gap-1.5">
                    <Users className="size-4" /> {task.team.name}
                  </dd>
                </div>
              )}
            </dl>

            {task.description && <p className="rounded-lg border border-edge bg-muted/40 p-3 text-sm whitespace-pre-wrap">{task.description}</p>}

            {task.status === 'DONE' && (
              <div className="rounded-lg border border-mint/30 bg-mint/10 p-3 text-sm">
                <p className="font-semibold text-mint">Done{task.completedAt ? ` · ${ago(task.completedAt)}` : ''}</p>
                {task.completionNote && <p className="mt-1 whitespace-pre-wrap">{task.completionNote}</p>}
              </div>
            )}

            {/* What the viewer may do: the assignee works it; the giver can also cancel. */}
            <div className="flex flex-wrap gap-2">
              {!canMove ? (
                <p className="text-sm text-muted-foreground">Only {task.assignee.name.split(' ')[0]} or whoever gave it can update this task.</p>
              ) : open && finishing ? (
                <div className="w-full space-y-2">
                  <Textarea rows={2} value={note} autoFocus placeholder="A short note for whoever gave it (optional)" onChange={(e) => setNote(e.target.value)} />
                  <div className="flex gap-2">
                    <Button onClick={() => move('DONE', note)} disabled={!!busy}>
                      <Check /> {busy === 'DONE' ? 'Saving…' : 'Mark done'}
                    </Button>
                    <Button variant="ghost" onClick={() => setFinishing(false)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  {open && (
                    <Button onClick={() => setFinishing(true)}>
                      <Check /> Mark done
                    </Button>
                  )}
                  {task.status === 'TODO' && (
                    <Button variant="outline" onClick={() => move('IN_PROGRESS')} disabled={!!busy}>
                      <Play /> Start
                    </Button>
                  )}
                  {(task.status === 'DONE' || task.status === 'CANCELLED') && (
                    <Button variant="outline" onClick={() => move('TODO')} disabled={!!busy}>
                      <RotateCcw /> Reopen
                    </Button>
                  )}
                  {open && canEdit && (
                    <Button variant="ghost" onClick={() => move('CANCELLED')} disabled={!!busy}>
                      <X /> Cancel task
                    </Button>
                  )}
                </>
              )}
            </div>

            <section aria-label="Comments" className="space-y-3 border-t border-edge pt-4">
              <h3 className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-muted-foreground uppercase">
                <MessageSquare className="size-3.5" /> Comments
              </h3>
              {data.comments.length === 0 ? (
                <p className="text-sm text-muted-foreground">No comments yet. Ask a question or share progress here.</p>
              ) : (
                <ul className="space-y-3">
                  {data.comments.map((c) => (
                    <li key={c.id} className="flex gap-2.5">
                      <PersonAvatar person={c.author} className="size-7" />
                      <div className="min-w-0">
                        <p className="text-xs text-muted-foreground">
                          <span className="font-semibold text-foreground">{c.author.name}</span> · {ago(c.createdAt)}
                        </p>
                        <p className="text-sm whitespace-pre-wrap">{c.body}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <form onSubmit={send} className="space-y-2">
                <Textarea rows={2} value={comment} aria-label="Write a comment" placeholder="Write a comment…" onChange={(e) => setComment(e.target.value)} />
                <Button type="submit" size="sm" disabled={!comment.trim() || busy === 'comment'}>
                  {busy === 'comment' ? 'Sending…' : 'Comment'}
                </Button>
              </form>
            </section>
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
