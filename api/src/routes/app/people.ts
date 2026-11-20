import express from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { hasCalendarScope } from '../../services/calendar/CalendarService';

// Names → people in this workspace, for scheduling ("Raj and Meera"). Each name resolves to
// exactly one person, several candidates (Pimon asks which), or nobody (Pimon asks for an email).

const router = express.Router();

const querySchema = z.object({
  names: z
    .string()
    .trim()
    .min(1, 'Give at least one name')
    .max(500)
    .transform((v) => [...new Set(v.split(',').map((n) => n.trim()).filter(Boolean))].slice(0, 10)),
});

const isExact = (name: string, email: string, q: string) => {
  const query = q.toLowerCase();
  const full = name.toLowerCase();
  return query === full || query === email.toLowerCase() || query === email.toLowerCase().split('@')[0] || full.split(/\s+/).includes(query);
};

/**
 * @swagger
 * /api/app/people/resolve:
 *   get:
 *     summary: Resolve up to 10 comma-separated names (or emails) to members of this workspace.
 *       When someone is called exactly that, only exact matches come back.
 *     tags: [People]
 *     parameters:
 *       - { in: query, name: names, required: true, schema: { type: string, example: "Raj, Meera" } }
 *     responses:
 *       200: { description: "{ results: [{ query, match: exact|partial|none, people: [{ userId, name, email, timeZone, calendarConnected, isYou }] }] }" }
 *       400: { description: Validation error }
 */
router.get('/resolve', async (req, res) => {
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message ?? 'Validation Error', errors: parsed.error.issues });
  const { id, organizationId } = req.user!;
  try {
    const results = await Promise.all(
      parsed.data.names.map(async (q) => {
        const rows = await prisma.organizationMembership.findMany({
          where: {
            organizationId,
            isActive: true,
            user: {
              isActive: true,
              OR: [{ firstName: { contains: q, mode: 'insensitive' } }, { lastName: { contains: q, mode: 'insensitive' } }, { email: { contains: q, mode: 'insensitive' } }],
            },
          },
          take: 10,
          select: {
            user: {
              select: { id: true, firstName: true, lastName: true, email: true, timezone: true, connectedAccounts: { where: { status: 'active' }, select: { scopes: true } } },
            },
          },
        });
        const people = rows.map(({ user }) => ({
          userId: user.id,
          name: [user.firstName, user.lastName].filter(Boolean).join(' '),
          email: user.email,
          timeZone: user.timezone,
          calendarConnected: user.connectedAccounts.some((a) => hasCalendarScope(a.scopes)),
          isYou: user.id === id,
        }));
        const exact = people.filter((p) => isExact(p.name, p.email, q));
        return { query: q, match: exact.length ? 'exact' : people.length ? 'partial' : 'none', people: exact.length ? exact : people };
      }),
    );
    return res.json({ results });
  } catch (error) {
    console.error('Error in GET /api/app/people/resolve:', error);
    return res.status(500).json({ message: 'Failed to look people up' });
  }
});

export default router;
