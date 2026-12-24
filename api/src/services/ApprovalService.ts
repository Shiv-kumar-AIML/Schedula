import { createHash } from 'crypto';
import type { ApprovalRequest, Prisma } from '@prisma/client';
import type { Request } from 'express';
import { prisma } from '../lib/prisma';
import { recordAuditEvent } from './AuditEventService';
import { createEntry, organizerName, validateEntry, type EntryInput } from './CalendarEntryService';
import { ActionError, type ActionDef, type AnyActionDef } from './approvalTypes';
import { CALL_ACTIONS } from './CallApprovalActions';
import { checkEntry, conflictMessage, describeConflict, openConflicts } from './ConflictService';
import { noticeInvited, pushCalendarChanged } from './MeetingNotices';
import { HR_ACTIONS } from './HrApprovalActions';
import { TASK_ACTIONS } from './TaskApprovalActions';
import { LEAVE_ACTIONS } from './LeaveApprovalActions';

// Pimon's approval flow (docs/06 "Approval flow"). A CHANGE tool never runs: Pimon proposes the
// exact operation, the API validates it and stores it with a hash and a plain-words summary,
// and only the person — in the app, never with the internal key — can confirm it. Confirming
// re-validates and runs it once. Each action is registered here; nothing else can be approved.

export const APPROVAL_TTL_MS = 15 * 60 * 1000;

const dayFmt = (date: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));
const clock = (hhmm: string) =>
  new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(new Date(`2000-01-01T${hhmm}:00Z`));

/** "Fri 20 Nov, 1:00 PM – 2:00 PM" / "Fri 20 Nov – Sat 21 Nov (all day)". Written by code, never the model. */
export const describeWhen = (input: EntryInput) => {
  if (input.allDay) {
    const last = input.endDate ?? input.date;
    return last === input.date ? `${dayFmt(input.date)} (all day)` : `${dayFmt(input.date)} – ${dayFmt(last)} (all day)`;
  }
  return `${dayFmt(input.date)}, ${clock(input.start!)} – ${clock(input.end!)}`;
};

type CalendarOk = { ok: true; input: EntryInput; timeZone: string; names: Map<string, string>; warnings?: string[] };

const calendarEntryCreate: ActionDef<CalendarOk> = {
  validate: (organizationId, userId, payload) => validateEntry(organizationId, userId, payload),
  // The card says who can't make it; confirming it is saying yes to exactly those (D45).
  prepare: async (organizationId, userId, checked) => {
    const check = await checkEntry(organizationId, userId, { ...checked.input, urgent: false }, checked.timeZone);
    const conflicts = check ? openConflicts(check, []) : [];
    return {
      ...checked,
      input: { ...checked.input, acceptedConflicts: conflicts.map((c) => c.userId) },
      warnings: conflicts.map((c) => describeConflict(c, checked.timeZone)),
    };
  },
  describe: ({ input, timeZone, names, warnings }) => {
    const guests = input.attendeeIds.map((id) => names.get(id) ?? 'someone');
    const summary = input.kind === 'BUSY' ? `Add busy time “${input.title}” to your calendar` : `Add the ${input.urgent ? 'urgent ' : ''}meeting “${input.title}” to your calendar`;
    const details = [
      `${describeWhen(input)} · ${timeZone.replace(/_/g, ' ')}`,
      ...(warnings ?? []).map((w) => `⚠ ${w}`),
      ...(input.kind === 'MEETING' ? [guests.length ? `With ${guests.join(', ')} — it shows on their Skedula calendars too` : 'Just you'] : ['Others only see that you’re busy']),
      ...(input.location ? [`Where: ${input.location}`] : []),
      ...(input.notes ? [`Notes: ${input.notes}`] : []),
      'Only on Skedula’s calendar. No emails are sent.',
    ];
    return { summary, details };
  },
  execute: async (req, { input, timeZone }) => {
    const { id, organizationId } = req.user!;
    // Someone became busy after the card was shown: say so instead of booking over them.
    const check = await checkEntry(organizationId, id, input, timeZone);
    const conflicts = check ? openConflicts(check, input.acceptedConflicts) : [];
    if (conflicts.length) throw new ActionError(`${conflictMessage(conflicts, timeZone)} Ask me for another time.`);
    const entry = await createEntry(organizationId, id, input, timeZone);
    await recordAuditEvent(req, { action: 'calendar_entry.created', entityType: 'CalendarEntry', entityId: entry.id, metadata: { kind: entry.kind, attendees: input.attendeeIds.length, via: 'pimon_approval' } });
    pushCalendarChanged(organizationId, input.attendeeIds, { action: 'added', entryId: entry.id, title: entry.title, by: organizerName(entry) });
    await noticeInvited(organizationId, organizerName(entry), entry, input.attendeeIds);
    return { entityId: entry.id, text: `${entry.kind === 'BUSY' ? 'Busy time' : 'Meeting'} “${entry.title}” added to your calendar: ${describeWhen(input)}.` };
  },
};

const ACTIONS: Record<string, AnyActionDef> = {
  'calendar_entry.create': calendarEntryCreate,
  ...HR_ACTIONS,
  ...TASK_ACTIONS,
  ...LEAVE_ACTIONS,
  ...CALL_ACTIONS,
};

export const APPROVAL_ACTIONS = Object.keys(ACTIONS);

/** Stable hash of exactly what will run (sorted keys), stored with the request and checked again on confirm. */
const canonical = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value as object).sort().map((k) => [k, canonical((value as Record<string, unknown>)[k])]))
      : value;
export const hashOf = (action: string, payload: unknown) => createHash('sha256').update(JSON.stringify(canonical({ action, payload }))).digest('hex');

export type ProposeResult = { ok: true; approval: ApprovalRequest } | { ok: false; message: string };

/** Validates and stores a proposal. Nothing is changed. */
export async function propose(organizationId: string, requesterId: string, conversationId: string, action: string, payload: unknown): Promise<ProposeResult> {
  const def = ACTIONS[action];
  if (!def) return { ok: false, message: `Unknown action "${action}"` };
  const valid = await def.validate(organizationId, requesterId, payload);
  if (!valid.ok) return { ok: false, message: valid.message };
  const checked = def.prepare ? await def.prepare(organizationId, requesterId, valid) : valid;
  // Store the normalised input (what will really run), not the raw proposal.
  const stored = JSON.parse(JSON.stringify(checked.input)) as Prisma.InputJsonValue;
  const { summary, details } = def.describe(checked);
  const approval = await prisma.approvalRequest.create({
    data: {
      organizationId,
      requesterId,
      conversationId,
      action,
      payload: stored,
      payloadHash: hashOf(action, stored),
      summary,
      details,
      expiresAt: new Date(Date.now() + APPROVAL_TTL_MS),
    },
  });
  return { ok: true, approval };
}

export type DecideResult = { status: number; approval?: ApprovalRequest; message?: string; reveal?: { label: string; url: string } };

/**
 * Runs an approval once. The status moves PENDING → EXECUTING in one conditional update, so a
 * double click (or two tabs) can't run it twice; a repeat confirm just returns the outcome.
 */
export async function approve(req: Request, approval: ApprovalRequest): Promise<DecideResult> {
  if (approval.status !== 'PENDING') return approval.status === 'APPROVED' ? { status: 200, approval } : { status: 409, approval, message: `This was already ${approval.status.toLowerCase()}.` };
  if (approval.expiresAt.getTime() < Date.now()) {
    const expired = await prisma.approvalRequest.update({ where: { id: approval.id }, data: { status: 'EXPIRED', decidedAt: new Date() } });
    return { status: 410, approval: expired, message: 'This expired. Ask Pimon again.' };
  }
  const def = ACTIONS[approval.action];
  if (!def || hashOf(approval.action, approval.payload) !== approval.payloadHash) {
    const failed = await prisma.approvalRequest.update({ where: { id: approval.id }, data: { status: 'FAILED', decidedAt: new Date(), resultText: 'It could not be verified.' } });
    return { status: 409, approval: failed, message: 'This request could not be verified. Nothing was changed.' };
  }
  const claimed = await prisma.approvalRequest.updateMany({ where: { id: approval.id, status: 'PENDING' }, data: { status: 'EXECUTING' } });
  if (claimed.count !== 1) {
    const now = await prisma.approvalRequest.findUnique({ where: { id: approval.id } });
    return { status: now?.status === 'APPROVED' ? 200 : 409, approval: now ?? approval };
  }
  // Re-validate as of now: people may have left the workspace since it was proposed.
  const checked = await def.validate(approval.organizationId, approval.requesterId, approval.payload);
  if (!checked.ok) {
    const failed = await prisma.approvalRequest.update({ where: { id: approval.id }, data: { status: 'FAILED', decidedAt: new Date(), resultText: checked.message } });
    return { status: 409, approval: failed, message: `Nothing was changed: ${checked.message}` };
  }
  try {
    const result = await def.execute(req, checked);
    const done = await prisma.approvalRequest.update({ where: { id: approval.id }, data: { status: 'APPROVED', decidedAt: new Date(), resultEntityId: result.entityId, resultText: result.text } });
    // `reveal` (e.g. a joining link) goes only into this response — it's never stored.
    return { status: 200, approval: done, ...(result.reveal ? { reveal: result.reveal } : {}) };
  } catch (error) {
    if (error instanceof ActionError) {
      const failed = await prisma.approvalRequest.update({ where: { id: approval.id }, data: { status: 'FAILED', decidedAt: new Date(), resultText: error.message } });
      return { status: 409, approval: failed, message: `Nothing was changed: ${error.message}` };
    }
    console.error('Approval execution failed', error);
    const failed = await prisma.approvalRequest.update({ where: { id: approval.id }, data: { status: 'FAILED', decidedAt: new Date(), resultText: 'Something went wrong. Nothing was changed.' } });
    return { status: 500, approval: failed, message: 'Something went wrong. Nothing was changed.' };
  }
}

export { toApprovalDto } from './approvalTypes';
