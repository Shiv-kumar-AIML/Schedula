import type { Prisma } from '@prisma/client';

/**
 * People whose name or email matches what was typed. Every word must match somewhere, so a full
 * name ("first last", in any order) finds the person: no single column holds both words.
 */
export const matchesPerson = (query: string): Prisma.UserWhereInput => ({
  AND: query
    .trim()
    .replace(/^@/, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6)
    .map((word) => ({
      OR: [
        { firstName: { contains: word, mode: 'insensitive' as const } },
        { lastName: { contains: word, mode: 'insensitive' as const } },
        { email: { contains: word, mode: 'insensitive' as const } },
      ],
    })),
});
