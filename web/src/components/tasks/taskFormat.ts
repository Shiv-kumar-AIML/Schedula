import { daysUntil, formatDay } from '@/lib/employees'
import type { Task, TaskPriority } from '@/types/task'

/** "Overdue · 2 days", "Today", "Tomorrow", "Fri 8 Jan" — from a due day. */
export const dueLabel = (task: Pick<Task, 'dueOn' | 'status'>) => {
  if (!task.dueOn) return null
  const d = daysUntil(task.dueOn)
  const open = task.status === 'TODO' || task.status === 'IN_PROGRESS'
  if (open && d < 0) return { text: `Overdue · ${-d} day${d === -1 ? '' : 's'}`, tone: 'late' as const }
  if (d === 0) return { text: 'Today', tone: open ? ('soon' as const) : ('plain' as const) }
  if (d === 1) return { text: 'Tomorrow', tone: open ? ('soon' as const) : ('plain' as const) }
  return { text: formatDay(task.dueOn, { weekday: 'short', day: 'numeric', month: 'short' }), tone: 'plain' as const }
}

export const PRIORITY_TONE: Record<TaskPriority, string> = {
  LOW: 'bg-muted text-muted-foreground',
  MEDIUM: 'bg-brand-soft text-brand-text',
  HIGH: 'bg-rose/15 text-rose-text',
  URGENT: 'bg-destructive/10 text-destructive',
}

/** Groups open tasks by when they're due; done ones go in their own group. */
export const groupTasks = (tasks: Task[]) => {
  const groups: { key: string; title: string; tasks: Task[] }[] = [
    { key: 'overdue', title: 'Overdue', tasks: [] },
    { key: 'today', title: 'Today', tasks: [] },
    { key: 'week', title: 'Next 7 days', tasks: [] },
    { key: 'later', title: 'Later', tasks: [] },
    { key: 'none', title: 'No due date', tasks: [] },
    { key: 'done', title: 'Done', tasks: [] },
  ]
  const at = (key: string) => groups.find((g) => g.key === key)!.tasks
  for (const t of tasks) {
    if (t.status === 'DONE' || t.status === 'CANCELLED') at('done').push(t)
    else if (!t.dueOn) at('none').push(t)
    else {
      const d = daysUntil(t.dueOn)
      at(d < 0 ? 'overdue' : d === 0 ? 'today' : d <= 7 ? 'week' : 'later').push(t)
    }
  }
  return groups.filter((g) => g.tasks.length)
}
