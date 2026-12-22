import { z } from 'zod';
import { prisma } from '../lib/prisma';
import type { ActionDef, AnyActionDef } from './approvalTypes';
import { ActionError } from './approvalTypes';
import { recordAuditEvent } from './AuditEventService';
import { LeaveError, applyLeave, applySchema, quoteLeave, type LeaveActor, type Quote } from './LeaveService';

// Pimon's leave action (docs/18_LEAVE.md): it proposes a leave; the same rules as the Apply
// button are checked when the card is made and again on Confirm, with the person's own record.

const firstIssue = (e: z.ZodError) => e.issues[0]?.message ?? 'That request isn’t valid.';
const dayText = (d: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`));
const daysText = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

const actorFor = async (organizationId: string, userId: string): Promise<LeaveActor | null> => {
  const m = await prisma.organizationMembership.findFirst({ where: { organizationId, userId, isActive: true }, select: { role: true } });
  return m ? { id: userId, organizationId, role: m.role } : null;
};

interface ApplyOk {
  ok: true;
  input: z.infer<typeof applySchema>;
  quote: Quote;
}

const leaveApply: ActionDef<ApplyOk> = {
  validate: async (organizationId, userId, payload) => {
    const parsed = applySchema.safeParse(payload);
    if (!parsed.success) return { ok: false, message: firstIssue(parsed.error) };
    const actor = await actorFor(organizationId, userId);
    if (!actor) return { ok: false, message: 'You are no longer in this workspace.' };
    try {
      const quote = await quoteLeave(actor, parsed.data);
      if (quote.problems.length) return { ok: false, message: quote.problems[0]! };
      return { ok: true, input: parsed.data, quote };
    } catch (error) {
      if (error instanceof LeaveError) return { ok: false, message: error.message };
      throw error;
    }
  },
  describe: ({ input, quote }) => {
    const range = input.startDate === input.endDate ? dayText(input.startDate) : `${dayText(input.startDate)} – ${dayText(input.endDate)}`;
    const half = quote.days === 0.5 ? ' (half day)' : '';
    return {
      summary: `Apply for ${daysText(quote.days)} of ${quote.leaveType.name}${half}`,
      details: [
        range,
        ...(quote.sandwichDays ? [`Includes ${daysText(quote.sandwichDays)} of weekend/holiday (sandwich rule)`] : []),
        ...(quote.balanceAfter != null ? [`Balance after: ${daysText(quote.balanceAfter)}`] : []),
        quote.leaveType.requiresApproval ? `Goes to ${quote.approver?.name ?? 'HR'} for approval` : 'Approved straight away (no approval needed)',
        ...(input.reason ? [`Reason: ${input.reason}`] : []),
      ],
    };
  },
  execute: async (req, { input }) => {
    try {
      const request = await applyLeave(req.user!, input);
      await recordAuditEvent(req, { action: 'leave.applied', entityType: 'LeaveRequest', entityId: request.id, metadata: { days: request.days, type: request.leaveType.name, via: 'pimon_approval' } });
      return { entityId: request.id, text: request.status === 'APPROVED' ? `${request.leaveType.name} booked: ${daysText(request.days)}.` : `Leave applied: ${daysText(request.days)} of ${request.leaveType.name}, waiting for ${request.approver ?? 'HR'}.` };
    } catch (error) {
      if (error instanceof LeaveError) throw new ActionError(error.message);
      throw error;
    }
  },
};

export const LEAVE_ACTIONS: Record<string, AnyActionDef> = {
  'leave.apply': leaveApply,
};
