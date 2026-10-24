import express from 'express';
import { z } from 'zod';
import { listOrganizationMembers } from '../../services/TeamService';

const router = express.Router();

const listQuerySchema = z.object({ q: z.string().max(100).optional() });

/**
 * @swagger
 * /api/app/members:
 *   get:
 *     summary: Active members of the current organization (optionally filtered by name/email)
 *     tags: [Members]
 *     parameters:
 *       - in: query
 *         name: q
 *         schema: { type: string, maxLength: 100 }
 *     responses:
 *       200: { description: Members }
 *       401: { description: Unauthorized }
 */
router.get('/', async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  try {
    return res.json({ members: await listOrganizationMembers(req.user!.organizationId, parsed.data.q) });
  } catch (error) {
    console.error('Error in GET /api/app/members:', error);
    return res.status(500).json({ message: 'Failed to load members' });
  }
});

export default router;
