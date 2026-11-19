import type { NextFunction, Request, Response } from 'express';
import type { OrganizationRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { isValidInternalServiceKey } from '../utils/internalServiceKey';
import { ACCESS_COOKIE, verifyAccessToken } from '../utils/sessionToken';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Shared authenticate middleware for every /api/app route. Two ways in:
//   1. The web app's JWT access cookie (source "manual").
//   2. ai-service acting for a user: X-Internal-Service-Key + X-User-Id + X-Organization-Id
//      (source "pimon"). The key only proves the CALLER is ai-service — it is never a way
//      around the user's own permissions: the same membership check below runs for both,
//      so Pimon can only ever do what that user could do in the web app.
//
// The membership/user/org are re-read from the DB on every request, so a removal or a
// deactivation takes effect on the next request rather than at the JWT's expiry.
export const authenticateUser = async (req: Request, res: Response, next: NextFunction) => {
  if (req.user) return next();

  try {
    let userId: string | undefined;
    let organizationId: string | undefined;
    let source: 'manual' | 'pimon' = 'manual';

    if (isValidInternalServiceKey(req.headers['x-internal-service-key'])) {
      const headerUserId = req.headers['x-user-id'];
      const headerOrgId = req.headers['x-organization-id'];
      if (typeof headerUserId !== 'string' || typeof headerOrgId !== 'string' || !UUID_PATTERN.test(headerUserId) || !UUID_PATTERN.test(headerOrgId)) {
        return res.status(401).json({ message: 'Unauthorized' });
      }
      userId = headerUserId;
      organizationId = headerOrgId;
      source = 'pimon';
    } else {
      const token = req.cookies?.[ACCESS_COOKIE];
      const payload = typeof token === 'string' ? verifyAccessToken(token) : null;
      if (!payload) return res.status(401).json({ message: 'Unauthorized' });
      if (!payload.org) {
        // Signed in but no workspace yet — the web app sends them to onboarding.
        return res.status(403).json({ message: 'Create or join a workspace first.', code: 'NO_WORKSPACE' });
      }
      userId = payload.sub;
      organizationId = payload.org;
    }

    const membership = await prisma.organizationMembership.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: {
        role: true,
        isActive: true,
        user: { select: { isActive: true } },
        organization: { select: { isActive: true } },
      },
    });

    if (!membership || !membership.user.isActive) {
      return res.status(401).json({ message: 'Unauthorized' });
    }
    if (!membership.isActive || !membership.organization.isActive) {
      return res.status(403).json({ message: 'You no longer have access to this organization.', code: 'ORGANIZATION_ACCESS_REVOKED' });
    }

    req.user = { id: userId, organizationId, role: membership.role, source };
    next();
  } catch (err) {
    console.error('Auth error:', err);
    return res.status(500).json({ message: 'Server error' });
  }
};

// For onboarding routes (create a workspace, accept an invite): a browser session that may not
// have a workspace yet. Never accepts the internal key — Pimon always acts inside a workspace.
export const authenticateIdentity = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const token = req.cookies?.[ACCESS_COOKIE];
    const payload = typeof token === 'string' ? verifyAccessToken(token) : null;
    if (!payload) return res.status(401).json({ message: 'Unauthorized' });
    const user = await prisma.user.findUnique({ where: { id: payload.sub }, select: { isActive: true } });
    if (!user?.isActive) return res.status(401).json({ message: 'Unauthorized' });
    req.identity = { userId: payload.sub, organizationId: payload.org };
    next();
  } catch (err) {
    console.error('Identity auth error:', err);
    return res.status(500).json({ message: 'Server error' });
  }
};

// Role gate — must run after authenticateUser. Roles are the starting defaults from the
// blueprint; swap this for capability checks once the permission matrix is decided.
export const requireRole = (...roles: OrganizationRole[]) => (req: Request, res: Response, next: NextFunction) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return res.status(403).json({ message: 'You do not have permission to do this.', code: 'FORBIDDEN' });
  }
  next();
};

export const MANAGER_ROLES: OrganizationRole[] = ['OWNER', 'ADMIN', 'MANAGER'];
