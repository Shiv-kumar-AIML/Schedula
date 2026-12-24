import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, CheckSquare } from 'lucide-react'
import api from '@/lib/api'
import { cn } from '@/lib/utils'
import { TASKS_CHANGED_EVENT, type Task } from '@/types/task'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { dueLabel } from '@/components/tasks/taskFormat'

/** Home: your open tasks, soonest due first. Hidden when you have none. */
export default function TasksCard() {
  const [tasks, setTasks] = useState<Task[] | null>(null)
  useEffect(() => {
    let live = true
    const load = () =>
      api
        .get<{ tasks: Task[] }>('/tasks', { params: { view: 'mine', status: 'open' } })
        .then((r) => live && setTasks(r.data.tasks))
        .catch(() => live && setTasks([]))
    void load()
    window.addEventListener(TASKS_CHANGED_EVENT, load)
    return () => {
      live = false
      window.removeEventListener(TASKS_CHANGED_EVENT, load)
    }
  }, [])
  const overdue = (tasks ?? []).filter((t) => dueLabel(t)?.tone === 'late').length
  return (
    <section className="panel flex flex-col p-4" aria-label="Your tasks">
      <div className="mb-2 flex items-center gap-2">
        <CheckSquare className="size-4" />
        <h2 className="flex-1 font-semibold">Your tasks</h2>
        {!!tasks?.length && (
        <span className="text-xs text-muted-foreground">
          {tasks.length} open{overdue ? <span className="font-semibold text-destructive"> · {overdue} overdue</span> : null}
        </span>
        )}
      </div>
      {!tasks ? (
        <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-9" />)}</div>
      ) : tasks.length === 0 ? (
        <p className="mb-3 text-sm text-muted-foreground">No tasks for you right now.</p>
      ) : (
      <ul className="mb-3 divide-y divide-edge/60">
        {tasks.slice(0, 4).map((t) => {
          const due = dueLabel(t)
          return (
            <li key={t.id}>
              <Link to={`/app/tasks?task=${encodeURIComponent(t.id)}`} className="flex min-h-11 items-center gap-3 py-2 hover:text-brand-text">
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{t.title}</span>
                {due && <span className={cn('shrink-0 text-xs', due.tone === 'late' ? 'font-semibold text-destructive' : due.tone === 'soon' ? 'font-semibold text-rose-text' : 'text-muted-foreground')}>{due.text}</span>}
                {!t.givenByMe && <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">from {t.createdBy.name.split(' ')[0]}</span>}
              </Link>
            </li>
          )
        })}
      </ul>
      )}
      <Button variant="outline" size="sm" className="mt-auto self-start" render={<Link to="/app/tasks" />} nativeButton={false}>
        All tasks <ArrowRight />
      </Button>
    </section>
  )
}
