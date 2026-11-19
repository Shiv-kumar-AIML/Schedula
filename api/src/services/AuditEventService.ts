import type { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { prisma } from '../lib/prisma';

interface AuditInput {
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Prisma.InputJsonValue;
}

// Records a consequential action. Never throws: an audit write failing must not undo or
// fail the action it describes — it is logged instead.
export const recordAuditEvent = async (req: Request, input: AuditInput): Promise<void> => {
  if (!req.user) return;
  try {
    await prisma.auditEvent.create({
      data: {
        organizationId: req.user.organizationId,
        actorUserId: req.user.id,
        source: req.user.source,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        metadata: input.metadata,
      },
    });
  } catch (err) {
    console.error('Failed to record audit event (non-fatal):', err);
  }
};
