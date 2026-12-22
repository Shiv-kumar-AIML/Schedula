import express from 'express';
import { z } from 'zod';
import { NotificationPreferenceError, getNotificationPreferences, listNotifications, markNotificationsRead, setNotificationPreference } from '../../services/NotificationService';

// The signed-in person's bell. Always scoped to req.user — nobody reads anyone else's.
const router = express.Router();

const readSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(100).optional() }).strict();
const preferenceSchema = z
  .object({ kind: z.string().min(1).max(60), bell: z.boolean().optional(), popup: z.boolean().optional() })
  .strict()
  .refine((v) => v.bell !== undefined || v.popup !== undefined, 'Nothing to update');

/**
 * @swagger
 * /api/app/notifications/preferences:
 *   get:
 *     summary: What reaches you, per kind of notification you can receive (bell and pop-up).
 *       Kinds that ask you to act always reach the bell (bellLocked).
 *     tags: [Notifications]
 *     responses:
 *       200: { description: "{ preferences: [{ kind, label, hint, bell, popup, bellLocked, popupOnly }] }" }
 *   put:
 *     summary: Change one kind — turn its bell entry or its pop-up on or off
 *     tags: [Notifications]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [kind]
 *             properties:
 *               kind: { type: string, example: task.comment }
 *               bell: { type: boolean }
 *               popup: { type: boolean }
 *     responses:
 *       200: { description: "{ preferences }" }
 *       400: { description: Unknown kind, or a bell that can't be turned off }
 */
router.get('/preferences', async (req, res) => {
  const { id, organizationId, role } = req.user!;
  try {
    return res.json({ preferences: await getNotificationPreferences(organizationId, id, role) });
  } catch (error) {
    console.error('Error in GET /api/app/notifications/preferences:', error);
    return res.status(500).json({ message: 'Failed to load your notification settings' });
  }
});

router.put('/preferences', async (req, res) => {
  const parsed = preferenceSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message ?? 'Validation Error', errors: parsed.error.issues });
  const { id, organizationId, role } = req.user!;
  try {
    return res.json({ preferences: await setNotificationPreference(organizationId, id, role, parsed.data) });
  } catch (error) {
    if (error instanceof NotificationPreferenceError) return res.status(400).json({ message: error.message });
    console.error('Error in PUT /api/app/notifications/preferences:', error);
    return res.status(500).json({ message: 'Failed to save your notification settings' });
  }
});

/**
 * @swagger
 * /api/app/notifications:
 *   get:
 *     summary: Your latest 30 notifications and how many are unread
 *     tags: [Notifications]
 *     responses:
 *       200: { description: "{ notifications, unreadCount }" }
 */
router.get('/', async (req, res) => {
  try {
    return res.json(await listNotifications(req.user!.organizationId, req.user!.id));
  } catch (error) {
    console.error('Error in GET /api/app/notifications:', error);
    return res.status(500).json({ message: 'Failed to load notifications' });
  }
});

/**
 * @swagger
 * /api/app/notifications/read:
 *   post:
 *     summary: Mark notifications read — the given ids, or all of yours when ids is omitted
 *     tags: [Notifications]
 *     responses:
 *       200: { description: "{ updated }" }
 */
router.post('/read', async (req, res) => {
  const parsed = readSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  try {
    const updated = await markNotificationsRead(req.user!.organizationId, req.user!.id, parsed.data.ids);
    return res.json({ updated });
  } catch (error) {
    console.error('Error in POST /api/app/notifications/read:', error);
    return res.status(500).json({ message: 'Failed to update notifications' });
  }
});

export default router;
