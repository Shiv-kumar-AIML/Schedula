import express from 'express';
import { z } from 'zod';
import { recordAuditEvent } from '../../services/AuditEventService';
import {
  TaskError,
  addComment,
  commentSchema,
  createTask,
  createTaskSchema,
  getTask,
  listAssignable,
  listTasks,
  setTaskStatus,
  statusSchema,
  updateTask,
  updateTaskSchema,
} from '../../services/TaskService';

// Tasks (docs/16_TASKS.md). Mounted behind authenticateUser. Who may assign, see, edit and
// complete a task is decided in services/TaskService.ts; another company's task reads as 404.

const router = express.Router();

const idParams = z.object({ id: z.string().uuid('Invalid task ID format') });
const listQuery = z.object({
  view: z.enum(['mine', 'given', 'team']).optional().default('mine'),
  status: z.enum(['open', 'done', 'all']).optional().default('open'),
  teamId: z.string().uuid().optional(),
});

const badRequest = (res: express.Response, error: z.ZodError) => res.status(400).json({ message: error.issues[0]?.message ?? 'Validation Error', errors: error.issues });

const fail = (res: express.Response, error: unknown, where: string, message: string) => {
  if (error instanceof TaskError) return res.status(error.status).json({ message: error.message, code: error.code });
  console.error(`Error in ${where}:`, error);
  return res.status(500).json({ message });
};

/**
 * @swagger
 * /api/app/tasks:
 *   get:
 *     summary: Tasks — view=mine (given to you), given (you gave others), team (your teams' tasks
 *       and your direct reports'); status=open|done|all. Soonest due first.
 *     tags: [Tasks]
 *     parameters:
 *       - { in: query, name: view, schema: { type: string, enum: [mine, given, team] } }
 *       - { in: query, name: status, schema: { type: string, enum: [open, done, all] } }
 *       - { in: query, name: teamId, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: "{ tasks }" }
 */
router.get('/', async (req, res) => {
  const parsed = listQuery.safeParse(req.query);
  if (!parsed.success) return badRequest(res, parsed.error);
  try {
    return res.json({ tasks: await listTasks(req.user!, parsed.data) });
  } catch (error) {
    return fail(res, error, 'GET /api/app/tasks', 'Failed to load tasks');
  }
});

/**
 * @swagger
 * /api/app/tasks/assignable:
 *   get:
 *     summary: People you can give a task to — yourself, your direct reports, members of teams you
 *       lead; everyone for owner, admin, HR and managers
 *     tags: [Tasks]
 *     responses:
 *       200: { description: "{ people }" }
 */
router.get('/assignable', async (req, res) => {
  try {
    return res.json({ people: await listAssignable(req.user!) });
  } catch (error) {
    return fail(res, error, 'GET /api/app/tasks/assignable', 'Failed to load people');
  }
});

/**
 * @swagger
 * /api/app/tasks:
 *   post:
 *     summary: Give someone a task (or yourself). The assignee is notified. A team task's assignee
 *       must be in that team.
 *     tags: [Tasks]
 *     responses:
 *       201: { description: "{ task }" }
 *       400: { description: Validation error, or the person/team isn't in this workspace }
 *       403: { description: You can't assign to that person }
 */
router.post('/', async (req, res) => {
  const parsed = createTaskSchema.safeParse(req.body ?? {});
  if (!parsed.success) return badRequest(res, parsed.error);
  try {
    const task = await createTask(req.user!, parsed.data);
    await recordAuditEvent(req, { action: 'task.created', entityType: 'Task', entityId: task.id, metadata: { assignee: task.assignee.userId } });
    return res.status(201).json({ task });
  } catch (error) {
    return fail(res, error, 'POST /api/app/tasks', 'Failed to create the task');
  }
});

/**
 * @swagger
 * /api/app/tasks/{id}:
 *   get:
 *     summary: One task with its comments (if you may see it)
 *     tags: [Tasks]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: "{ task, comments }" }
 *       404: { description: Not found or not yours to see }
 *   patch:
 *     summary: Change the title, notes, due date, priority, person or team (whoever gave it, or a manager)
 *     tags: [Tasks]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: "{ task }" }
 *       403: { description: Not allowed }
 *       404: { description: Not found }
 */
router.get('/:id', async (req, res) => {
  const parsed = idParams.safeParse(req.params);
  if (!parsed.success) return badRequest(res, parsed.error);
  try {
    const result = await getTask(req.user!, parsed.data.id);
    if (!result) return res.status(404).json({ message: 'Task not found' });
    return res.json(result);
  } catch (error) {
    return fail(res, error, 'GET /api/app/tasks/:id', 'Failed to load the task');
  }
});

router.patch('/:id', async (req, res) => {
  const params = idParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  const body = updateTaskSchema.safeParse(req.body ?? {});
  if (!body.success) return badRequest(res, body.error);
  try {
    const task = await updateTask(req.user!, params.data.id, body.data);
    await recordAuditEvent(req, { action: 'task.updated', entityType: 'Task', entityId: task.id, metadata: { fields: Object.keys(body.data) } });
    return res.json({ task });
  } catch (error) {
    return fail(res, error, 'PATCH /api/app/tasks/:id', 'Failed to update the task');
  }
});

/**
 * @swagger
 * /api/app/tasks/{id}/status:
 *   post:
 *     summary: Start, finish (with an optional note), reopen or cancel. Finishing notifies whoever
 *       gave it, the team's leads and the person's manager. Only the giver or a manager cancels.
 *     tags: [Tasks]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: "{ task }" }
 *       403: { description: Not allowed }
 *       404: { description: Not found }
 */
router.post('/:id/status', async (req, res) => {
  const params = idParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  const body = statusSchema.safeParse(req.body ?? {});
  if (!body.success) return badRequest(res, body.error);
  try {
    const task = await setTaskStatus(req.user!, params.data.id, body.data.status, body.data.note);
    await recordAuditEvent(req, { action: 'task.status_changed', entityType: 'Task', entityId: task.id, metadata: { status: task.status } });
    return res.json({ task });
  } catch (error) {
    return fail(res, error, 'POST /api/app/tasks/:id/status', 'Failed to update the task');
  }
});

/**
 * @swagger
 * /api/app/tasks/{id}/comments:
 *   post:
 *     summary: Comment on a task you can see. The other side (giver or assignee) is notified.
 *     tags: [Tasks]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       201: { description: "{ comment }" }
 *       404: { description: Not found }
 */
router.post('/:id/comments', async (req, res) => {
  const params = idParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  const body = commentSchema.safeParse(req.body ?? {});
  if (!body.success) return badRequest(res, body.error);
  try {
    return res.status(201).json({ comment: await addComment(req.user!, params.data.id, body.data.body) });
  } catch (error) {
    return fail(res, error, 'POST /api/app/tasks/:id/comments', 'Failed to add the comment');
  }
});

export default router;
