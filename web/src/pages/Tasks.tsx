import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Check, MessageSquare, Plus } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { usePageTitle } from '@/hooks/usePageTitle'
import { apiErrorMessage, cn } from '@/lib/utils'
import { PRIORITY_LABELS, TASKS_CHANGED_EVENT, type Task } from '@/types/task'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import PageHeader from '@/components/shared/PageHeader'
import { PersonAvatar } from '@/components/people/PersonRow'
import NewTaskDialog from '@/components/tasks/NewTaskDialog'
import TaskSheet from '@/components/tasks/TaskSheet'
import { PRIORITY_TONE, dueLabel, groupTasks } from '@/components/tasks/taskFormat'

type View = 'mine' | 'given' | 'team'
type Show = 'open' | 'done'

const EMPTY: Record<View, Record<Show, string>> = {
  mine: { open: 'Nothing on your plate. When someone gives you a task, it shows up here — and you get a notification.', done: 'Tasks you finish show up here.' },
  given: { open: 'You haven’t given anyone a task. Use New task, or ask Pimon: “give <person> the Q4 report by Friday”.', done: 'Tasks you gave that are finished show up here.' },
  team: { open: 'No open tasks in your teams.', done: 'Finished team tasks show up here.' },
}

function TaskRow({ task, view, onOpen, onDone }: { task: Task; view: View; onOpen: () => void; onDone: () => void }) {
  const due = dueLabel(task)
  const finished = task.status === 'DONE' || task.status === 'CANCELLED'
  // In "given" and "team" the useful face is who it's for; in "mine", who it's from.
  const who = view === 'mine' ? (task.givenByMe ? null : task.createdBy) : task.assignee
  return (
    <li className="panel flex items-center gap-3 p-3">
      {task.mine && !finished ? (
        <button
          type="button"
          onClick={onDone}
          aria-label={`Mark “${task.title}” done`}
          className="flex size-6 shrink-0 items-center justify-center rounded-md border-2 border-edge bg-card text-transparent transition-colors hover:border-mint hover:text-mint"
        >
          <Check className="size-3.5" />
        </button>
      ) : (
        <span className={cn('flex size-6 shrink-0 items-center justify-center rounded-md border-2', finished ? 'border-mint bg-mint text-white' : 'border-edge')} aria-hidden>
          {finished && <Check className="size-3.5" />}
        </span>
      )}
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
        <p className={cn('truncate font-medium', finished && 'text-muted-foreground line-through decoration-1')}>{task.title}</p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          {due && <span className={cn(due.tone === 'late' && 'font-semibold text-destructive', due.tone === 'soon' && 'font-semibold text-rose-text')}>{due.text}</span>}
          {task.status === 'IN_PROGRESS' && <span className="font-semibold text-brand-text">In progress</span>}
          {task.team && <span>{task.team.name}</span>}
          {task.commentCount > 0 && (
            <span className="inline-flex items-center gap-0.5">
              <MessageSquare className="size-3" /> {task.commentCount}
            </span>
          )}
        </p>
      </button>
      {task.priority !== 'MEDIUM' && <span className={cn('hidden rounded-md px-2 py-0.5 text-[11px] font-semibold sm:inline', PRIORITY_TONE[task.priority])}>{PRIORITY_LABELS[task.priority]}</span>}
      {who && (
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground" title={view === 'mine' ? `From ${who.name}` : `For ${who.name}`}>
          <PersonAvatar person={who} className="size-6" />
          <span className="hidden max-w-28 truncate md:inline">{who.name}</span>
        </span>
      )}
    </li>
  )
}

/** Tasks: what's given to you, what you gave, and your teams' work (D36). */
export default function Tasks() {
  usePageTitle('Tasks')
  const [params, setParams] = useSearchParams()
  const [view, setView] = useState<View>('mine')
  const [show, setShow] = useState<Show>('open')
  const [tasks, setTasks] = useState<Task[] | null>(null)
  const [creating, setCreating] = useState(false)
  const openId = params.get('task')

  const fetchTasks = useCallback((v: View, s: Show) => api.get<{ tasks: Task[] }>('/tasks', { params: { view: v, status: s } }).then((r) => r.data.tasks), [])

  const reload = useCallback(() => {
    fetchTasks(view, show)
      .then(setTasks)
      .catch((err) => toast.error(apiErrorMessage(err, 'Could not load tasks.')))
  }, [fetchTasks, view, show])

  useEffect(() => {
    let live = true
    fetchTasks(view, show)
      .then((t) => live && setTasks(t))
      .catch((err) => {
        if (!live) return
        toast.error(apiErrorMessage(err, 'Could not load tasks.'))
        setTasks([])
      })
    // A task you're part of changed somewhere (someone finished one you gave): reload.
    const onRemote = () => {
      fetchTasks(view, show).then((t) => live && setTasks(t), () => {})
    }
    window.addEventListener(TASKS_CHANGED_EVENT, onRemote)
    return () => {
      live = false
      window.removeEventListener(TASKS_CHANGED_EVENT, onRemote)
    }
  }, [fetchTasks, view, show])

  const groups = useMemo(() => (tasks ? groupTasks(tasks) : []), [tasks])
  const overdue = tasks?.filter((t) => dueLabel(t)?.tone === 'late').length ?? 0

  const openTask = (id: string | null) => {
    const next = new URLSearchParams(params)
    if (id) next.set('task', id)
    else next.delete('task')
    setParams(next, { replace: true })
  }

  const quickDone = async (task: Task) => {
    try {
      await api.post(`/tasks/${encodeURIComponent(task.id)}/status`, { status: 'DONE' })
      setTasks((list) => list?.filter((t) => t.id !== task.id) ?? list)
      toast.success(task.givenByMe ? 'Done' : `Done. ${task.createdBy.name.split(' ')[0]} has been told.`, {
        action: { label: 'Undo', onClick: () => void api.post(`/tasks/${encodeURIComponent(task.id)}/status`, { status: 'TODO' }).then(reload) },
      })
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not update the task.'))
    }
  }

  const changeView = (v: View) => {
    setTasks(null)
    setView(v)
  }
  const changeShow = (s: Show) => {
    setTasks(null)
    setShow(s)
  }

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Tasks"
        subtitle={tasks && show === 'open' ? `${tasks.length} open${overdue ? ` · ${overdue} overdue` : ''}` : 'Work given to you, and work you gave.'}
        actions={
          <Button size="lg" onClick={() => setCreating(true)}>
            <Plus /> New task
          </Button>
        }
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Tabs value={view} onValueChange={(v) => changeView(v as View)}>
          <TabsList>
            <TabsTrigger value="mine">My tasks</TabsTrigger>
            <TabsTrigger value="given">Given by me</TabsTrigger>
            <TabsTrigger value="team">Team</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex gap-1.5" role="radiogroup" aria-label="Show">
          {(['open', 'done'] as Show[]).map((s) => (
            <Button key={s} size="sm" variant={show === s ? 'default' : 'outline'} role="radio" aria-checked={show === s} onClick={() => changeShow(s)}>
              {s === 'open' ? 'Open' : 'Done'}
            </Button>
          ))}
        </div>
      </div>

      {!tasks ? (
        <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16" />)}</div>
      ) : tasks.length === 0 ? (
        <div className="panel p-8 text-center text-sm text-muted-foreground">{EMPTY[view][show]}</div>
      ) : (
        <div className="space-y-6">
          {groups.map((g) => (
            <section key={g.key} aria-label={g.title}>
              {show === 'open' && (
                <h2 className={cn('mb-2 text-xs font-bold tracking-wide uppercase', g.key === 'overdue' ? 'text-destructive' : 'text-muted-foreground')}>
                  {g.title} <span className="font-semibold tabular-nums opacity-70">{g.tasks.length}</span>
                </h2>
              )}
              <ul className="space-y-2">
                {g.tasks.map((t) => (
                  <TaskRow key={t.id} task={t} view={view} onOpen={() => openTask(t.id)} onDone={() => void quickDone(t)} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {creating && (
        <NewTaskDialog
          onOpenChange={setCreating}
          onCreated={(task) => {
            toast.success(task.mine ? 'Task added' : `${task.assignee.name.split(' ')[0]} has been told.`)
            if ((view === 'mine' && task.mine) || (view === 'given' && !task.mine) || view === 'team') reload()
          }}
        />
      )}
      <TaskSheet
        taskId={openId}
        onClose={() => openTask(null)}
        onChanged={(task) => setTasks((list) => list?.map((t) => (t.id === task.id ? task : t)) ?? list)}
      />
    </div>
  )
}
