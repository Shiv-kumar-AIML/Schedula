import express from 'express';
import { z } from 'zod';
import { guestLimiter } from '../../middleware/rateLimiters';
import { MeetingError, guestJoin, guestView } from '../../services/MeetingService';

// A meeting guest's link (D43): PUBLIC — no session. The token in the path is the only key; it
// unlocks one meeting's video room and nothing else (no chat, no people, no workspace).
// Rate-limited per IP.

const router = express.Router();

const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{40,64}$/);

const fail = (res: express.Response, error: unknown, where: string) => {
  if (error instanceof MeetingError) return res.status(error.status).json({ message: error.message, code: error.code });
  console.error(`Error in ${where}:`, error);
  return res.status(500).json({ message: 'Something went wrong. Try again in a moment.' });
};
const notValid = (res: express.Response) => res.status(404).json({ message: 'This link isn’t valid. Ask the person who invited you for a new one.', code: 'NOT_FOUND' });

/**
 * @swagger
 * /api/app/guest/{token}:
 *   get:
 *     summary: Public — a guest link's meeting (title, time, organiser, company, the guest's name, whether it's live)
 *     tags: [Meetings]
 *     responses:
 *       200: { description: "{ guestName, title, start, end, organizer, company, status, canJoin }" }
 *       404: { description: Not valid or removed }
 *       410: { description: The meeting has ended }
 */
router.get('/:token', guestLimiter, async (req, res) => {
  const token = tokenSchema.safeParse(req.params.token);
  if (!token.success) return notValid(res);
  try {
    return res.json(await guestView(token.data));
  } catch (error) {
    return fail(res, error, 'GET /api/app/guest/:token');
  }
});

/**
 * @swagger
 * /api/app/guest/{token}/join:
 *   post:
 *     summary: Public — a guest's video ticket (this room only, as "<name> (guest)"). Only while the meeting is live.
 *     tags: [Meetings]
 *     responses:
 *       200: { description: "{ url, token, room, identity, title }" }
 *       409: { description: "WAITING — nobody from the company has started it yet" }
 *       410: { description: The meeting has ended }
 */
router.post('/:token/join', guestLimiter, async (req, res) => {
  const token = tokenSchema.safeParse(req.params.token);
  if (!token.success) return notValid(res);
  try {
    return res.json(await guestJoin(token.data));
  } catch (error) {
    return fail(res, error, 'POST /api/app/guest/:token/join');
  }
});

export default router;
