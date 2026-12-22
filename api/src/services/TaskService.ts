import type { OrganizationRole, Prisma, TaskPriority, TaskStatus } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { emitToUsers } from '../realtime/socket';
import { notify } from './NotificationService';
import { daySchema } from './SchedulingService';

// Tasks (docs/16_TASKS.md): a manager or lead gives someone work, they mark it done, and the
// people who care are told. Every query is scoped by organizationId; the composite foreign keys
// (Task → OrganizationMembership / Team) make a cross-company assignee or team impossible.

/** Workspace roles that may assign to and see anyone's tasks. */
export const TASK_MANAGER_ROLES: OrganizationRole[] = ['OWNER', 'ADMIN', 'HR', 'MANAGER'];

export interface TaskActor {
  id: string;
  organizationId: string;
  role: OrganizationRole;
}

export class TaskError extends Error {
  constructor(
    public status: 400 | 403 | 404 | 409,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

// ─── Schemas (shared by the routes and Pimon's approval actions) ─────────────

const title = z.string().trim().min(1, 'Give the task a title').max(200);
const description = z.string().trim().max(5000).nullish();
const priority = z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']);

export const createTaskSchema = z
  .object({
    title,
    description,
    assigneeUserId: z.string().uuid('Pick who it’s for'),
    teamId: z.string().uuid().nullish(),
    dueOn: daySchema.nullish(),
    priority: priority.optional().default('MEDIUM'),
  })
  .strict();

export const updateTaskSchema = z
  .object({
    title: title.optional(),
    description,
    assigneeUserId: z.string().uuid().optional(),
    teamId: z.string().uuid().nullish(),
    dueOn: daySchema.nullish(),
    priority: priority.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export const statusSchema = z
  .object({
    status: z.enum(['TODO', 'IN_PROGRESS', 'DONE', 'CANCELLED']),
    note: z.string().trim().max(1000).nullish(),
  })
  .strict();

export const commentSchema = z.object({ body: z.string().trim().min(1, 'Write something').max(2000) }).strict();

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;

// ─── Shapes ─────────────────────────────────────────────────────────────────

const PERSON = { select: { userId: true, user: { select: { firstName: true, lastName: true, avatarUrl: true } } } } as const;

const TASK_SELECT = {
  id: true,
  title: true,
  description: true,
  status: true,
  priority: true,
  dueOn: true,
  completedAt: true,
  completionNote: true,
  createdAt: true,
  updatedAt: true,
  assignee: PERSON,
  createdBy: PERSON,
  team: { select: { id: true, name: true } },
  _count: { select: { comments: true } },
} satisfies Prisma.TaskSelect;

type TaskRow = Prisma.TaskGetPayload<{ select: typeof TASK_SELECT }>;
type PersonRow = TaskRow['assignee'];

const person = (p: PersonRow) => ({
  userId: p.userId,
  name: [p.user.firstName, p.user.lastName].filter(Boolean).join(' '),
  avatarUrl: p.user.avatarUrl,
});

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const toDbDay = (d: string) => new Date(`${d}T00:00:00.000Z`);

export const toTask = (t: TaskRow, viewerId: string) => ({
  id: t.id,
  title: t.title,
  description: t.description,
  status: t.status,
  priority: t.priority,
  dueOn: day(t.dueOn),
  completedAt: t.completedAt,
  completionNote: t.completionNote,
  createdAt: t.createdAt,
  updatedAt: t.updatedAt,
  assignee: person(t.assignee),
  createdBy: person(t.createdBy),
  team: t.team,
  commentCount: t._count.comments,
  mine: t.assignee.userId === viewerId,
  givenByMe: t.createdBy.userId === viewerId,
});

export type TaskDto = ReturnType<typeof toTask>;

// ─── Who may do what ────────────────────────────────────────────────────────

const isTaskManager = (role: OrganizationRole) => TASK_MANAGER_ROLES.includes(role);

/** userIds whose manager (EmployeeProfile.managerId) is the actor: their direct reports. */
const directReportIds = async (organizationId: string, managerUserId: string) => {
  const me = await prisma.employeeProfile.findUnique({ where: { organizationId_userId: { organizationId, userId: managerUserId } }, select: { id: true } });
  if (!me) return [];
  const rows = await prisma.employeeProfile.findMany({ where: { organizationId, managerId: me.id, userId: { not: null } }, select: { userId: true } });
  return rows.map((r) => r.userId!);
};

const ledTeamIds = async (organizationId: string, userId: string) =>
  (await prisma.teamMembership.findMany({ where: { userId, role: 'LEAD', team: { organizationId } }, select: { teamId: true } })).map((m) => m.teamId);

/**
 * Who the actor may give work to: themself; anyone, for owner/admin/HR/managers; their direct
 * reports; and members of teams they lead. Returns active members only.
 */
export const assignableUserIds = async (actor: TaskActor): Promise<Set<string> | 'anyone'> => {
  if (isTaskManager(actor.role)) return 'anyone';
  const [reports, teams] = await Promise.all([directReportIds(actor.organizationId, actor.id), ledTeamIds(actor.organizationId, actor.id)]);
  const teamMembers = teams.length ? await prisma.teamMembership.findMany({ where: { teamId: { in: teams } }, select: { userId: true } }) : [];
  return new Set([actor.id, ...reports, ...teamMembers.map((m) => m.userId)]);
};

/** People the actor can assign to, for the picker (active members, with job facts). */
export const listAssignable = async (actor: TaskActor) => {
  const allowed = await assignableUserIds(actor);
  const members = await prisma.organizationMembership.findMany({
    where: { organizationId: actor.organizationId, isActive: true, ...(allowed === 'anyone' ? {} : { userId: { in: [...allowed] } }) },
    select: {
      userId: true,
      user: { select: { firstName: true, lastName: true, avatarUrl: true } },
      employee: { select: { designation: true } },
    },
    orderBy: { user: { firstName: 'asc' } },
    take: 500,
  });
  return members.map((m) => ({
    userId: m.userId,
    name: [m.user.firstName, m.user.lastName].filter(Boolean).join(' '),
    avatarUrl: m.user.avatarUrl,
    designation: m.employee?.designation ?? null,
    isYou: m.userId === actor.id,
  }));
};

/** Checks an assignment; returns the assignee's name. Team (if any) must contain the assignee. */
export const checkAssignment = async (actor: TaskActor, assigneeUserId: string, teamId: string | null | undefined) => {
  const assignee = await prisma.organizationMembership.findFirst({
    where: { organizationId: actor.organizationId, userId: assigneeUserId, isActive: true },
    select: { user: { select: { firstName: true, lastName: true } } },
  });
  if (!assignee) throw new TaskError(400, 'That person isn’t in this workspace.', 'NOT_A_MEMBER');
  if (teamId) {
    const team = await prisma.team.findFirst({ where: { id: teamId, organizationId: actor.organizationId }, select: { id: true } });
    if (!team) throw new TaskError(400, 'That team isn’t in this workspace.');
    const inTeam = await prisma.teamMembership.findUnique({ where: { teamId_userId: { teamId, userId: assigneeUserId } }, select: { id: true } });
    if (!inTeam) throw new TaskError(400, 'They aren’t in that team.', 'NOT_IN_TEAM');
  }
  const allowed = await assignableUserIds(actor);
  if (allowed !== 'anyone' && !allowed.has(assigneeUserId)) {
    throw new TaskError(403, 'You can give tasks to yourself, your direct reports and the teams you lead.', 'CANNOT_ASSIGN');
  }
  return [assignee.user.firstName, assignee.user.lastName].filter(Boolean).join(' ');
};

/**
 * The task if the actor may see it: assignee, creator, team members of a team task, the
 * assignee's manager, and workspace managers. Anything else reads as not found.
 */
const visibleTask = async (actor: TaskActor, id: string) => {
  const task = await prisma.task.findFirst({ where: { id, organizationId: actor.organizationId }, select: { ...TASK_SELECT, teamId: true, assigneeUserId: true, createdByUserId: true } });
  if (!task) return null;
  if (task.assigneeUserId === actor.id || task.createdByUserId === actor.id || isTaskManager(actor.role)) return task;
  if (task.teamId && (await prisma.teamMembership.findUnique({ where: { teamId_userId: { teamId: task.teamId, userId: actor.id } }, select: { id: true } }))) return task;
  if ((await directReportIds(actor.organizationId, actor.id)).includes(task.assigneeUserId)) return task;
  return null;
};

/** The creator and workspace managers edit a task; the assignee only moves its status. */
const canEdit = (actor: TaskActor, task: { createdByUserId: string }) => task.createdByUserId === actor.id || isTaskManager(actor.role);

// ─── Reads ──────────────────────────────────────────────────────────────────

export type TaskView = 'mine' | 'given' | 'team';
export type StatusFilter = 'open' | 'done' | 'all';

const STATUS_WHERE: Record<StatusFilter, Prisma.TaskWhereInput> = {
  open: { status: { in: ['TODO', 'IN_PROGRESS'] } },
  done: { status: { in: ['DONE', 'CANCELLED'] } },
  all: {},
};

export const listTasks = async (actor: TaskActor, opts: { view: TaskView; status: StatusFilter; teamId?: string }) => {
  const base: Prisma.TaskWhereInput = { organizationId: actor.organizationId, ...STATUS_WHERE[opts.status] };
  let where: Prisma.TaskWhereInput;
  if (opts.view === 'mine') where = { ...base, assigneeUserId: actor.id };
  else if (opts.view === 'given') where = { ...base, createdByUserId: actor.id, assigneeUserId: { not: actor.id } };
  else {
    // Team tasks: tasks on teams I'm in (or one team I'm in), plus my direct reports' tasks.
    const myTeams = (await prisma.teamMembership.findMany({ where: { userId: actor.id, team: { organizationId: actor.organizationId } }, select: { teamId: true } })).map((m) => m.teamId);
    const teams = opts.teamId ? (myTeams.includes(opts.teamId) || isTaskManager(actor.role) ? [opts.teamId] : []) : myTeams;
    const reports = opts.teamId ? [] : await directReportIds(actor.organizationId, actor.id);
    where = { ...base, OR: [{ teamId: { in: teams } }, { assigneeUserId: { in: reports } }] };
  }
  const rows = await prisma.task.findMany({
    where,
    select: TASK_SELECT,
    orderBy: [{ dueOn: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
    take: 300,
  });
  return rows.map((t) => toTask(t, actor.id));
};

export const getTask = async (actor: TaskActor, id: string) => {
  const task = await visibleTask(actor, id);
  if (!task) return null;
  const comments = await prisma.taskComment.findMany({
    where: { organizationId: actor.organizationId, taskId: id },
    orderBy: { createdAt: 'asc' },
    take: 200,
    select: { id: true, body: true, createdAt: true, author: PERSON },
  });
  const dto = toTask(task, actor.id);
  return {
    // What this viewer may do, decided here (the same rules the writes enforce).
    task: { ...dto, canEdit: canEdit(actor, task), canUpdateStatus: dto.mine || canEdit(actor, task) },
    comments: comments.map((c) => ({ id: c.id, body: c.body, createdAt: c.createdAt, author: person(c.author) })),
  };
};

// ─── Writes ─────────────────────────────────────────────────────────────────

/** Tells everyone looking at a task list to reload (push-only; the list is re-read over REST). */
const pushChanged = (organizationId: string, userIds: Iterable<string>, taskId: string) => emitToUsers(organizationId, userIds, 'task:changed', { taskId });

const actorName = async (actor: TaskActor) => {
  const u = await prisma.user.findUnique({ where: { id: actor.id }, select: { firstName: true, lastName: true } });
  return u ? [u.firstName, u.lastName].filter(Boolean).join(' ') : 'Someone';
};

const dueText = (dueOn: string | null | undefined) =>
  dueOn ? ` · due ${new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${dueOn}T12:00:00Z`))}` : '';

export const createTask = async (actor: TaskActor, input: CreateTaskInput) => {
  await checkAssignment(actor, input.assigneeUserId, input.teamId);
  const row = await prisma.task.create({
    data: {
      organizationId: actor.organizationId,
      title: input.title,
      description: input.description || null,
      assigneeUserId: input.assigneeUserId,
      createdByUserId: actor.id,
      teamId: input.teamId || null,
      dueOn: input.dueOn ? toDbDay(input.dueOn) : null,
      priority: input.priority as TaskPriority,
    },
    select: TASK_SELECT,
  });
  if (input.assigneeUserId !== actor.id) {
    await notify({
      organizationId: actor.organizationId,
      userId: input.assigneeUserId,
      kind: 'task.assigned',
      title: `${await actorName(actor)} gave you a task: ${row.title}`,
      body: `${row.priority === 'URGENT' || row.priority === 'HIGH' ? `${row.priority === 'URGENT' ? 'Urgent' : 'High priority'}` : ''}${dueText(input.dueOn)}`.replace(/^ · /, '') || null,
      entityType: 'Task',
      entityId: row.id,
    });
  }
  pushChanged(actor.organizationId, [actor.id, input.assigneeUserId], row.id);
  return toTask(row, actor.id);
};


export const updateTask = async (actor: TaskActor, id: string, input: UpdateTaskInput) => {
  const task = await visibleTask(actor, id);
  if (!task) throw new TaskError(404, 'Task not found');
  if (!canEdit(actor, task)) throw new TaskError(403, 'Only whoever gave this task (or a manager) can change it.', 'FORBIDDEN');
  const assigneeUserId = input.assigneeUserId ?? task.assigneeUserId;
  const teamId = input.teamId !== undefined ? input.teamId : (task.team?.id ?? null);
  if (input.assigneeUserId !== undefined || input.teamId !== undefined) await checkAssignment(actor, assigneeUserId, teamId);
  const { dueOn, ...rest } = input;
  const row = await prisma.task.update({
    where: { id },
    data: { ...rest, ...(dueOn !== undefined ? { dueOn: dueOn ? toDbDay(dueOn) : null } : {}) },
    select: TASK_SELECT,
  });
  if (input.assigneeUserId && input.assigneeUserId !== task.assigneeUserId && input.assigneeUserId !== actor.id) {
    await notify({ organizationId: actor.organizationId, userId: input.assigneeUserId, kind: 'task.assigned', title: `${await actorName(actor)} gave you a task: ${row.title}`, body: dueText(day(row.dueOn)).replace(/^ · /, '') || null, entityType: 'Task', entityId: id });
  }
  pushChanged(actor.organizationId, [actor.id, task.assigneeUserId, assigneeUserId, task.createdByUserId], id);
  return toTask(row, actor.id);
};

/**
 * Moves a task's status. The assignee and the creator (and managers) may; only the creator or a
 * manager may cancel. Marking it DONE tells whoever gave it, the team's leads (for a team task)
 * and the assignee's manager.
 */
export const setTaskStatus = async (actor: TaskActor, id: string, status: TaskStatus, note?: string | null) => {
  const task = await visibleTask(actor, id);
  if (!task) throw new TaskError(404, 'Task not found');
  const isAssignee = task.assigneeUserId === actor.id;
  if (!isAssignee && !canEdit(actor, task)) throw new TaskError(403, 'Only the person it’s for, or whoever gave it, can update it.', 'FORBIDDEN');
  if (status === 'CANCELLED' && !canEdit(actor, task)) throw new TaskError(403, 'Only whoever gave this task (or a manager) can cancel it.', 'FORBIDDEN');
  if (task.status === status) return toTask(task, actor.id);

  const done = status === 'DONE';
  const row = await prisma.task.update({
    where: { id },
    data: { status, completedAt: done ? new Date() : null, completionNote: done ? note || null : null },
    select: TASK_SELECT,
  });

  if (done) {
    const name = await actorName(actor);
    const recipients = new Map<string, string>();
    if (task.createdByUserId !== actor.id) recipients.set(task.createdByUserId, `${name} finished “${row.title}”`);
    if (task.teamId) {
      const leads = await prisma.teamMembership.findMany({ where: { teamId: task.teamId, role: 'LEAD' }, select: { userId: true } });
      for (const l of leads) if (!recipients.has(l.userId)) recipients.set(l.userId, `${name} finished “${row.title}” in ${row.team?.name}`);
    }
    const assigneeEmployee = await prisma.employeeProfile.findUnique({
      where: { organizationId_userId: { organizationId: actor.organizationId, userId: task.assigneeUserId } },
      select: { manager: { select: { userId: true } } },
    });
    const manager = assigneeEmployee?.manager?.userId;
    if (manager && !recipients.has(manager)) recipients.set(manager, `${name} finished “${row.title}”`);
    recipients.delete(actor.id);
    await Promise.all(
      [...recipients].map(([userId, title]) =>
        notify({ organizationId: actor.organizationId, userId, kind: 'task.done', title, body: note || null, entityType: 'Task', entityId: id }),
      ),
    );
  } else if (status === 'CANCELLED' && task.assigneeUserId !== actor.id) {
    await notify({ organizationId: actor.organizationId, userId: task.assigneeUserId, kind: 'task.cancelled', title: `“${row.title}” was cancelled`, body: null, entityType: 'Task', entityId: id });
  }
  pushChanged(actor.organizationId, [actor.id, task.assigneeUserId, task.createdByUserId], id);
  return toTask(row, actor.id);
};

export const addComment = async (actor: TaskActor, id: string, body: string) => {
  const task = await visibleTask(actor, id);
  if (!task) throw new TaskError(404, 'Task not found');
  const comment = await prisma.taskComment.create({
    data: { organizationId: actor.organizationId, taskId: id, authorUserId: actor.id, body },
    select: { id: true, body: true, createdAt: true, author: PERSON },
  });
  // The other side of the task hears about it.
  const name = await actorName(actor);
  const others = new Set([task.assigneeUserId, task.createdByUserId]);
  others.delete(actor.id);
  await Promise.all(
    [...others].map((userId) =>
      notify({ organizationId: actor.organizationId, userId, kind: 'task.comment', title: `${name} commented on “${task.title}”`, body: body.length > 140 ? `${body.slice(0, 139)}…` : body, entityType: 'Task', entityId: id }),
    ),
  );
  pushChanged(actor.organizationId, [actor.id, task.assigneeUserId, task.createdByUserId], id);
  return { id: comment.id, body: comment.body, createdAt: comment.createdAt, author: person(comment.author) };
};
