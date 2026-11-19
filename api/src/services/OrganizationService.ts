import crypto from 'crypto';
import type { Prisma } from '@prisma/client';

export const slugify = (name: string): string =>
  name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'org';

// A short random suffix keeps slugs unique without a lookup loop.
export const uniqueSlug = (name: string): string => `${slugify(name)}-${crypto.randomBytes(3).toString('hex')}`;

// Creates an organization with its first member as OWNER — the one way an organization is
// born (sign-up today; "create another organization" later).
export const createOrganizationWithOwner = (
  tx: Prisma.TransactionClient,
  input: { name: string; timezone: string; ownerUserId: string; emailDomain: string | null },
) =>
  tx.organization.create({
    data: {
      name: input.name,
      slug: uniqueSlug(input.name),
      timezone: input.timezone,
      emailDomain: input.emailDomain,
      memberships: { create: { userId: input.ownerUserId, role: 'OWNER' } },
    },
  });

export const isValidTimeZone = (zone: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};
