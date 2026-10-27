import express from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { isValidTimeZone } from '../../services/OrganizationService';

// The signed-in user's own profile. Mounted behind authenticateUser.
const router = express.Router();

const updateSchema = z
  .object({
    firstName: z.string().trim().min(1, 'First name is required').max(80).optional(),
    lastName: z.string().trim().max(80).optional(),
    // null = follow the workspace's timezone.
    timezone: z.string().max(64).refine(isValidTimeZone, 'Invalid timezone').nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

/**
 * @swagger
 * /api/app/profile:
 *   patch:
 *     summary: Update your own name and timezone (null timezone = use the workspace's)
 *     tags: [Profile]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               firstName: { type: string, maxLength: 80 }
 *               lastName: { type: string, maxLength: 80 }
 *               timezone: { type: string, nullable: true, example: Asia/Kolkata }
 *     responses:
 *       200: { description: Updated profile }
 *       400: { description: Validation error }
 *       401: { description: Unauthorized }
 */
router.patch('/', async (req, res) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  try {
    const user = await prisma.user.update({
      where: { id: req.user!.id },
      data: parsed.data,
      select: { id: true, email: true, firstName: true, lastName: true, timezone: true, avatarUrl: true },
    });
    return res.json({ user });
  } catch (error) {
    console.error('Error in PATCH /api/app/profile:', error);
    return res.status(500).json({ message: 'Failed to update profile' });
  }
});

export default router;
