import { z } from 'zod';
import { recordAuditEvent } from './AuditEventService';
import { peopleIn } from './calendar/CalendarService';
import { CALL_PEOPLE_MAX, startCall, type CallInput } from './CallService';
import { ChatError, accessibleConversation, recipientIds } from './ChatService';
import { checkTime, describeConflict, isConflict } from './ConflictService';
import { MeetingError, videoConfig } from './MeetingService';
import { ActionError, type ActionDef, type AnyActionDef } from './approvalTypes';

// "Pimon, call them" (D46). Same rules and code as the Call button in a chat. The card says who is
// busy, because a normal call won't ring them; only an urgent one does.

const schema = z
  .object({
    conversationId: z.string().uuid('Invalid conversation ID format').optional(),
    attendeeIds: z.array(z.string().uuid('Invalid user ID format')).max(CALL_PEOPLE_MAX).default([]),
    title: z.string().trim().max(200).nullish(),
    urgent: z.boolean().default(false),
  })
  .strict()
  .refine((v) => !!v.conversationId !== v.attendeeIds.length > 0, 'Call everyone in a chat, or the people you name');

type CallOk = { ok: true; input: CallInput; people: { userId: string; name: string }[]; warnings?: string[] };

const callStart: ActionDef<CallOk> = {
  validate: async (organizationId, userId, payload) => {
    const parsed = schema.safeParse(payload);
    if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? 'Validation Error' };
    if (!videoConfig()) return { ok: false, message: 'Calls aren’t set up on this server yet.' };
    const { conversationId } = parsed.data;
    let ids = [...new Set(parsed.data.attendeeIds)].filter((u) => u !== userId);
    if (conversationId) {
      const conversation = await accessibleConversation({ id: userId, organizationId }, conversationId);
      if (!conversation) return { ok: false, message: 'You’re no longer in that chat.' };
      ids = (await recipientIds(conversation)).filter((u) => u !== userId);
    }
    const people = await peopleIn(organizationId, ids);
    if (!people.length) return { ok: false, message: 'There’s nobody to call.' };
    if (people.length !== ids.length) return { ok: false, message: 'Everyone you call must be in this company.' };
    if (people.length > CALL_PEOPLE_MAX) return { ok: false, message: `A call can ring up to ${CALL_PEOPLE_MAX} people. Plan a meeting instead.` };
    return {
      ok: true,
      input: { ...(conversationId ? { conversationId } : { attendeeIds: ids }), title: parsed.data.title || null, urgent: parsed.data.urgent },
      people: people.map(({ userId: id, name }) => ({ userId: id, name })),
    };
  },
  prepare: async (organizationId, userId, checked) => {
    const now = new Date();
    const check = await checkTime(organizationId, userId, { startAt: now, endAt: new Date(now.getTime() + 60_000), attendeeIds: checked.people.map((p) => p.userId), suggest: false }, now);
    return { ...checked, warnings: check.people.filter((p) => !p.isYou && isConflict(p)).map((p) => describeConflict(p, check.timeZone)) };
  },
  describe: ({ input, people, warnings }) => {
    const names = people.slice(0, 5).map((p) => p.name);
    const who = people.length > 5 ? `${names.join(', ')} and ${people.length - 5} more` : names.join(', ');
    return {
      summary: `${input.urgent ? 'Start an urgent call' : 'Start a call'} with ${who}`,
      details: [
        ...(input.title ? [`About: ${input.title}`] : []),
        ...(warnings ?? []).map((w) => `⚠ ${w}`),
        input.urgent ? 'It rings everyone, even if they’re busy.' : warnings?.length ? 'It rings the people who are free. The others see it in their bell and can join.' : 'It starts now and rings them in Skedula.',
      ],
    };
  },
  execute: async (req, { input }) => {
    try {
      const call = await startCall(req.user!, input);
      await recordAuditEvent(req, { action: 'call.started', entityType: 'CalendarEntry', entityId: call.meetingId, metadata: { urgent: input.urgent, created: call.created, via: 'pimon_approval' } });
      const rung = call.ringing.map((p) => p.name);
      return { entityId: call.meetingId, text: rung.length ? `“${call.title}” started. Ringing ${rung.slice(0, 5).join(', ')}${rung.length > 5 ? ` and ${rung.length - 5} more` : ''}.` : `“${call.title}” is open. Join to talk.` };
    } catch (error) {
      if (error instanceof MeetingError || error instanceof ChatError) throw new ActionError(error.message);
      throw error;
    }
  },
};

export const CALL_ACTIONS: Record<string, AnyActionDef> = { 'call.start': callStart };
