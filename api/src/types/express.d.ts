import type { OrganizationRole } from '@prisma/client';

declare global {
  namespace Express {
    interface Request {
      // Set by authenticateUser (middleware/auth.ts) on every authenticated request.
      user?: {
        id: string;
        organizationId: string;
        role: OrganizationRole;
        // "manual" = the web app, "pimon" = ai-service acting on this user's behalf.
        source: 'manual' | 'pimon';
      };
      // Set by authenticateIdentity on onboarding routes (the session may have no workspace).
      identity?: {
        userId: string;
        organizationId: string | null;
      };
    }
  }
}

export {};
