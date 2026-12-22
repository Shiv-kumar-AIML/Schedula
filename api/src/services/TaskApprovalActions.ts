import { z } from 'zod';
import { prisma } from '../lib/prisma';
import type { AnyActionDef, ActionDef } from './approvalTypes';
import { ActionError } from './approvalTypes';
import { recordAuditEvent } from './AuditEventService';
import { TASK_MANAGER_ROLES, TaskError, checkAssignment, createTask, createTaskSchema, getTask, setTaskStatus, type TaskActor } from './TaskService';

// Pimon's task actions (docs/16_TASKS.md): proposed by Pimon, checked with the same schema and the
// same "who may assign / update" rules as the routes, with the requester's own role, and run only
// when the person confirms in the app.

type Fail = { ok: false; message: string };
const fail = (message: string): Fail => ({ ok: false, message });
const firstIssue = (e: z.ZodError) => e.issues[0]?.message ?? 'That request isn’t valid.';
const dayText = (d: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`));
const PRIORITY = { LOW: 'Low', MEDIUM: 'Normal', HIGH: 'High', URGENT: 'Urgent' } as const;
const STATUS = { TODO: 'To do', IN_PROGRESS: 'In progress', DONE: 'Done', CANCELLED: 'Cancelled' } as const;

const actorFor = async (organizationId: string, userId: string): Promise<TaskActor | null> => {
  const m = await prisma.organizationMembership.findFirst({ where: { organizationId, userId, isActive: true }, select: { role: true } });
  return m ? { id: userId, organizationId, role: m.role } : null;
};

const run = async <T>(work: () => Promise<T>) => {
  try {
    return await work();
  } catch (error) {
    if (error instanceof TaskError) throw new ActionError(error.message);
    throw error;
  }
};

interface CreateOk {
  ok: true;
  input: z.infer<typeof createTaskSchema>;
  names: { assignee: string; team: string | null; self: boolean };
}

const taskCreate: ActionDef<CreateOk> = {
  validate: async (organizationId, userId, payload) => {
    const parsed = createTaskSchema.safeParse(payload);
    if (!parsed.success) return fail(firstIssue(parsed.error));
    const actor = await actorFor(organizationId, userId);
    if (!actor) return fail('You are no longer in this workspace.');
    let assignee: string;
    try {
      assignee = await checkAssignment(actor, parsed.data.assigneeUserId, parsed.data.teamId);
    } catch (error) {
      if (error instanceof TaskError) return fail(error.message);
      throw error;
    }
    const team = parsed.data.teamId ? ((await prisma.team.findFirst({ where: { id: parsed.data.teamId, organizationId }, select: { name: true } }))?.name ?? null) : null;
    return { ok: true, input: parsed.data, names: { assignee, team, self: parsed.data.assigneeUserId === userId } };
  },
  describe: ({ input, names }) => ({
    summary: names.self ? `Add a task for yourself: “${input.title}”` : `Give ${names.assignee} a task: “${input.title}”`,
    details: [
      input.dueOn ? `Due ${dayText(input.dueOn)}` : 'No due date',
      `Priority: ${PRIORITY[input.priority]}${names.team ? ` · Team: ${names.team}` : ''}`,
      ...(input.description ? [input.description.length > 200 ? `${input.description.slice(0, 199)}…` : input.description] : []),
      ...(names.self ? [] : [`${names.assignee} is told about it.`]),
    ],
  }),
  execute: async (req, { input, names }) => {
    const task = await run(() => createTask(req.user!, input));
    await recordAuditEvent(req, { action: 'task.created', entityType: 'Task', entityId: task.id, metadata: { assignee: task.assignee.userId, via: 'pimon_approval' } });
    return { entityId: task.id, text: names.self ? `Task “${task.title}” added.` : `${names.assignee} has the task “${task.title}”.` };
  },
};

const statusPayload = z
  .object({ taskId: z.string().uuid(), status: z.enum(['TODO', 'IN_PROGRESS', 'DONE', 'CANCELLED']), note: z.string().trim().max(1000).nullish() })
  .strict();

interface StatusOk {
  ok: true;
  input: z.infer<typeof statusPayload>;
  names: { title: string };
}

const taskStatus: ActionDef<StatusOk> = {
  validate: async (organizationId, userId, payload) => {
    const parsed = statusPayload.safeParse(payload);
    if (!parsed.success) return fail(firstIssue(parsed.error));
    const actor = await actorFor(organizationId, userId);
    if (!actor) return fail('You are no longer in this workspace.');
    const found = await getTask(actor, parsed.data.taskId);
    if (!found) return fail('That task isn’t one you can see.');
    const { task } = found;
    const canEdit = task.givenByMe || TASK_MANAGER_ROLES.includes(actor.role);
    if (!task.mine && !canEdit) return fail('Only the person it’s for, or whoever gave it, can update it.');
    if (parsed.data.status === 'CANCELLED' && !canEdit) return fail('Only whoever gave this task (or a manager) can cancel it.');
    if (task.status === parsed.data.status) return fail(`It’s already ${STATUS[task.status].toLowerCase()}.`);
    return { ok: true, input: parsed.data, names: { title: task.title } };
  },
  describe: ({ input, names }) => ({
    summary:
      input.status === 'DONE'
        ? `Mark “${names.title}” as done`
        : input.status === 'CANCELLED'
          ? `Cancel the task “${names.title}”`
          : input.status === 'IN_PROGRESS'
            ? `Start “${names.title}”`
            : `Reopen “${names.title}”`,
    details: [
      ...(input.note ? [`Note: ${input.note}`] : []),
      ...(input.status === 'DONE' ? ['Whoever gave it, the team’s leads and the manager are told.'] : []),
    ],
  }),
  execute: async (req, { input, names }) => {
    const task = await run(() => setTaskStatus(req.user!, input.taskId, input.status, input.note));
    await recordAuditEvent(req, { action: 'task.status_changed', entityType: 'Task', entityId: task.id, metadata: { status: task.status, via: 'pimon_approval' } });
    return { entityId: task.id, text: `“${names.title}” is now ${STATUS[task.status].toLowerCase()}.` };
  },
};

export const TASK_ACTIONS: Record<string, AnyActionDef> = {
  'task.create': taskCreate,
  'task.status': taskStatus,
};
