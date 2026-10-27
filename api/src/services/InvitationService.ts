import crypto from 'crypto';
import type { OrganizationRole, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';

export const INVITE_TTL_DAYS = 7;

// Domains anyone can sign up on — never allowed as a workspace's auto-join domain, or every
// Gmail user would walk into the company.
export const FREE_MAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com',
  'yahoo.co.in', 'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com', 'zoho.com',
  'rediffmail.com', 'gmx.com', 'yandex.com', 'mail.com',
]);

export const emailDomain = (email: string) => email.split('@')[1]?.toLowerCase() ?? '';

export class InvitationError extends Error {
  constructor(
    public code: 'INVITE_NOT_FOUND' | 'INVITE_EXPIRED' | 'INVITE_EMAIL_MISMATCH',
    message: string,
  ) {
    super(message);
  }
}

const hashToken = (raw: string) => crypto.createHash('sha256').update(raw).digest('hex');

export const inviteUrl = (rawToken: string) =>
  `${(process.env.PUBLIC_WEB_URL || 'http://localhost:4051').replace(/\/+$/, '')}/invite/${rawToken}`;

export const createInvitation = async (input: {
  organizationId: string;
  invitedById: string;
  email: string | null;
  role: OrganizationRole;
}) => {
  const raw = crypto.randomBytes(32).toString('base64url');
  const invitation = await prisma.invitation.create({
    data: {
      organizationId: input.organizationId,
      invitedById: input.invitedById,
      email: input.email,
      role: input.role,
      tokenHash: hashToken(raw),
      expiresAt: new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000),
    },
    select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
  });
  // The raw token exists only in this response — it can't be shown again later.
  return { invitation, url: inviteUrl(raw) };
};

/** A usable invitation for a raw token, or an InvitationError explaining why not. */
export const findUsableInvitation = async (db: Prisma.TransactionClient | typeof prisma, rawToken: string) => {
  const invitation = await db.invitation.findUnique({
    where: { tokenHash: hashToken(rawToken) },
    include: { organization: { select: { id: true, name: true, isActive: true } } },
  });
  if (!invitation || invitation.revokedAt || !invitation.organization.isActive) {
    throw new InvitationError('INVITE_NOT_FOUND', 'This invite link is not valid. Ask for a new one.');
  }
  // An email invite is used up once accepted; a link invite stays usable until it expires.
  if (invitation.expiresAt <= new Date() || (invitation.email && invitation.acceptedAt)) {
    throw new InvitationError('INVITE_EXPIRED', 'This invite has expired. Ask for a new one.');
  }
  return invitation;
};

type UsableInvitation = Awaited<ReturnType<typeof findUsableInvitation>>;

/** Adds the user to the invitation's workspace (or re-activates them). Returns the workspace id. */
export const acceptInvitation = async (
  tx: Prisma.TransactionClient,
  rawToken: string,
  user: { id: string; email: string },
): Promise<string> => joinFromInvitation(tx, await findUsableInvitation(tx, rawToken), user);

/**
 * Accepts an EMAIL invite by id — for the onboarding screen, which lists invites addressed to
 * the signed-in email (the raw link token isn't stored, so it can't be used there).
 */
export const acceptOwnEmailInvitation = async (
  tx: Prisma.TransactionClient,
  invitationId: string,
  user: { id: string; email: string },
): Promise<string> => {
  const invitation = await tx.invitation.findUnique({
    where: { id: invitationId },
    include: { organization: { select: { id: true, name: true, isActive: true } } },
  });
  const usable =
    invitation &&
    invitation.email?.toLowerCase() === user.email.toLowerCase() &&
    !invitation.revokedAt &&
    !invitation.acceptedAt &&
    invitation.expiresAt > new Date() &&
    invitation.organization.isActive;
  if (!usable) throw new InvitationError('INVITE_NOT_FOUND', 'This invite is no longer available.');
  return joinFromInvitation(tx, invitation, user);
};

const joinFromInvitation = async (
  tx: Prisma.TransactionClient,
  invitation: UsableInvitation,
  user: { id: string; email: string },
): Promise<string> => {
  if (invitation.email && invitation.email.toLowerCase() !== user.email.toLowerCase()) {
    throw new InvitationError(
      'INVITE_EMAIL_MISMATCH',
      `This invite is for ${invitation.email}. Sign in with that account to accept it.`,
    );
  }

  const existing = await tx.organizationMembership.findUnique({
    where: { organizationId_userId: { organizationId: invitation.organizationId, userId: user.id } },
  });
  if (!existing) {
    await tx.organizationMembership.create({
      data: { organizationId: invitation.organizationId, userId: user.id, role: invitation.role },
    });
  } else if (!existing.isActive) {
    await tx.organizationMembership.update({ where: { id: existing.id }, data: { isActive: true, role: invitation.role } });
  }
  // An already-active member keeps their current role — an invite never demotes anyone.

  if (invitation.email) {
    await tx.invitation.update({ where: { id: invitation.id }, data: { acceptedAt: new Date(), acceptedById: user.id } });
  }
  return invitation.organizationId;
};

/** Joins the first workspace that auto-admits this email's domain. Returns its id, or null. */
export const autoJoinByDomain = async (tx: Prisma.TransactionClient, user: { id: string; email: string }) => {
  const domain = emailDomain(user.email);
  if (!domain || FREE_MAIL_DOMAINS.has(domain)) return null;
  const organization = await tx.organization.findFirst({
    where: { autoJoinEnabled: true, autoJoinDomain: domain, isActive: true },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (!organization) return null;
  await tx.organizationMembership.upsert({
    where: { organizationId_userId: { organizationId: organization.id, userId: user.id } },
    create: { organizationId: organization.id, userId: user.id, role: 'MEMBER' },
    update: {},
  });
  return organization.id;
};

/** Email invites waiting for this address (shown on the onboarding screen). */
export const pendingInvitationsFor = (email: string) =>
  prisma.invitation.findMany({
    where: { email: email.toLowerCase(), acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() }, organization: { isActive: true } },
    select: { id: true, role: true, expiresAt: true, organization: { select: { id: true, name: true } } },
    orderBy: { createdAt: 'desc' },
  });
