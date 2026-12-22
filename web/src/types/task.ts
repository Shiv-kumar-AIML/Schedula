export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED'
export type TaskPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT'

export interface TaskPerson {
  userId: string
  name: string
  avatarUrl: string | null
}

export interface Task {
  id: string
  title: string
  description: string | null
  status: TaskStatus
  priority: TaskPriority
  dueOn: string | null
  completedAt: string | null
  completionNote: string | null
  createdAt: string
  updatedAt: string
  assignee: TaskPerson
  createdBy: TaskPerson
  team: { id: string; name: string } | null
  commentCount: number
  // Given to me / given by me.
  mine: boolean
  givenByMe: boolean
  // Only on GET /tasks/:id: what you may do with it.
  canEdit?: boolean
  canUpdateStatus?: boolean
}

export interface TaskComment {
  id: string
  body: string
  createdAt: string
  author: TaskPerson
}

export interface AssignablePerson {
  userId: string
  name: string
  avatarUrl: string | null
  designation: string | null
  isYou: boolean
}

export const PRIORITY_LABELS: Record<TaskPriority, string> = { LOW: 'Low', MEDIUM: 'Normal', HIGH: 'High', URGENT: 'Urgent' }
export const STATUS_LABELS: Record<TaskStatus, string> = { TODO: 'To do', IN_PROGRESS: 'In progress', DONE: 'Done', CANCELLED: 'Cancelled' }

/** Fired when a task changes (socket 'task:changed'): open task lists reload. */
export const TASKS_CHANGED_EVENT = 'skedula:tasks-changed'
