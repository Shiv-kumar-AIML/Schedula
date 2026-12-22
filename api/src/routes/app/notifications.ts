import express from 'express';
import { z } from 'zod';
import { listNotifications, markNotificationsRead } from '../../services/NotificationService';

// The signed-in person's bell. Always scoped to req.user — nobody reads anyone else's.
const router = express.Router();

const readSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(100).optional() }).strict();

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
