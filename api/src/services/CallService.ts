import type { MeetingStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { emitToUsers } from '../realtime/socket';
import { ChatError, accessibleConversation, activeMemberIds, getOrCreateDirect, postSkedulaMessage, pushCards, recipientIds, type ChatUser, type ConversationCore } from './ChatService';
import { checkTime, isConflict, toPersonCheckDto, type PersonCheck } from './ConflictService';
import { pushCalendarChanged } from './MeetingNotices';
import { JOIN_LATE_MS, MeetingError, joinState, markEnded, nameOf, videoConfig, visibleMeeting } from './MeetingService';
import { notify } from './NotificationService';

// Calls (docs/07 "Calls", D46): a meeting that starts now, usually from a chat. It is an ordinary
// meeting row (`instant`), so the room, documents, Pimon, guests and permissions are the same code.
// What's different: it rings, the chat it came from is its chat, and it's over when the room
// empties. A normal call rings only people who are free; an urgent one rings everybody.

export const CALL_MINUTES = 30;
/** A chat with more people than this is a meeting to plan, not a call to ring. */
export const CALL_PEOPLE_MAX = 50;
/** Don't let a slow Google/Outlook read hold up a call: after this, people ring as if free. */
const CHECK_TIMEOUT_MS = 4000;

export interface CallInput {
  /** Call everyone in this chat… */
  conversationId?: string;
  /** …or these people (one person: your direct chat with them). */
  attendeeIds?: string[];
  title?: string | null;
  urgent: boolean;
}

export interface CallResult {
  meetingId: string;
  title: string;
  conversationId: string | null;
  /** False = there was a call going on already, and you're joining it. */
  created: boolean;
  ringing: { userId: string; name: string }[];
  /** Told in their bell and the chat, but not rung: they're busy or away. */
  notRung: ReturnType<typeof toPersonCheckDto>[];
}

const callSelect = { id: true, title: true, instant: true, urgent: true, createdById: true, startAt: true, startedAt: true, endAt: true, allDay: true, meetingStatus: true, attendees: { select: { userId: true } } } as const;

const openCallIn = (organizationId: string, conversationId: string) =>
  prisma.calendarEntry.findFirst({ where: { organizationId, sourceConversationId: conversationId, instant: true, meetingStatus: { not: 'ENDED' } }, select: callSelect });

const stillOpen = (e: { meetingStatus: MeetingStatus; endAt: Date }, now: Date) => e.meetingStatus === 'LIVE' || (e.meetingStatus === 'SCHEDULED' && now.getTime() <= e.endAt.getTime() + JOIN_LATE_MS);

/** Who this call is for, and the chat it belongs to. */
const whoFor = async (actor: ChatUser, input: CallInput): Promise<{ conversation: ConversationCore | null; others: string[] }> => {
  if (input.conversationId) {
    const conversation = await accessibleConversation(actor, input.conversationId);
    if (!conversation) throw new ChatError(404, 'Conversation not found');
    return { conversation, others: (await recipientIds(conversation)).filter((u) => u !== actor.id) };
  }
  const wanted = [...new Set(input.attendeeIds ?? [])].filter((u) => u !== actor.id);
  const others = await activeMemberIds(actor.organizationId, wanted);
  if (others.length !== wanted.length) throw new ChatError(400, 'Everyone you call must be in this company.');
  if (others.length !== 1) return { conversation: null, others };
  const { id } = await getOrCreateDirect(actor, others[0]!);
  return { conversation: await accessibleConversation(actor, id), others };
};

const defaultTitle = async (actor: ChatUser, conversation: ConversationCore | null, others: string[]) => {
  if (conversation?.kind === 'TEAM') {
    const team = await prisma.team.findUnique({ where: { id: conversation.teamId! }, select: { name: true } });
    return `${team?.name ?? 'Team'} call`;
  }
  if (conversation?.title) return `${conversation.title} call`.slice(0, 200);
  const people = await prisma.user.findMany({ where: { id: { in: [actor.id, ...others.slice(0, 3)] } }, select: { id: true, firstName: true } });
  const first = (id: string) => people.find((p) => p.id === id)?.firstName ?? 'Someone';
  return `Call: ${[actor.id, ...others.slice(0, 2)].map(first).join(', ')}${others.length > 2 ? ` +${others.length - 2}` : ''}`;
};

/** Rings the free ones (everyone when urgent) and leaves a note in everybody's bell. */
const ring = async (actor: ChatUser, call: { id: string; title: string; urgent: boolean; startAt: Date }, others: string[], conversationId: string | null) => {
  const me = await prisma.user.findUnique({ where: { id: actor.id }, select: { firstName: true, lastName: true, avatarUrl: true } });
  const by = nameOf(me ?? { firstName: null, lastName: null });
  let checks: PersonCheck[] = [];
  let timer: NodeJS.Timeout | undefined;
  try {
    const now = new Date();
    const result = await Promise.race([
      checkTime(actor.organizationId, actor.id, { startAt: now, endAt: new Date(now.getTime() + 60_000), attendeeIds: others, excludeEntryId: call.id, suggest: false }, now),
      new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), CHECK_TIMEOUT_MS))),
    ]);
    checks = result?.people ?? [];
  } catch (error) {
    console.error('Availability check for a call failed (ringing everyone):', error);
  } finally {
    clearTimeout(timer);
  }
  const quiet = call.urgent ? [] : checks.filter((c) => !c.isYou && isConflict(c));
  const quietIds = new Set(quiet.map((c) => c.userId));
  const rung = others.filter((u) => !quietIds.has(u));
  emitToUsers(actor.organizationId, rung, 'call:ringing', {
    call: { id: call.id, title: call.title, urgent: call.urgent, conversationId },
    from: { userId: actor.id, name: by, avatarUrl: me?.avatarUrl ?? null },
  });
  const notices = await Promise.allSettled(
    others.map((userId) =>
      notify({
        organizationId: actor.organizationId,
        userId,
        kind: 'call.incoming',
        title: call.urgent ? `Urgent call from ${by}` : `${by} called you`,
        body: quietIds.has(userId) ? `${call.title} · it didn’t ring because you’re busy` : call.title,
        entityType: 'CalendarEntry',
        entityId: call.id,
      }),
    ),
  );
  for (const n of notices) if (n.status === 'rejected') console.error('Call notice failed (non-fatal):', n.reason);
  const names = new Map((await prisma.user.findMany({ where: { id: { in: rung } }, select: { id: true, firstName: true, lastName: true } })).map((u) => [u.id, nameOf(u)]));
  return { ringing: rung.map((userId) => ({ userId, name: names.get(userId) ?? 'Someone' })), notRung: quiet.map(toPersonCheckDto) };
};

/** Joining a call that's already going: the caller and anyone new in the chat are added to it. */
const joinOpenCall = async (actor: ChatUser, open: NonNullable<Awaited<ReturnType<typeof openCallIn>>>, conversation: ConversationCore, others: string[], urgent: boolean): Promise<CallResult> => {
  const inCall = new Set([open.createdById, ...open.attendees.map((a) => a.userId)]);
  const missing = [actor.id, ...others].filter((u) => !inCall.has(u));
  if (missing.length) await prisma.calendarEntryAttendee.createMany({ data: missing.map((userId) => ({ organizationId: actor.organizationId, entryId: open.id, userId })), skipDuplicates: true });
  const base = { meetingId: open.id, title: open.title, conversationId: conversation.id, created: false };
  // Someone makes a running call urgent: now it rings everyone who isn't in it.
  if (!urgent || open.urgent) return { ...base, ringing: [], notRung: [] };
  await prisma.calendarEntry.update({ where: { id: open.id }, data: { urgent: true } });
  const joined = await prisma.calendarEntryAttendee.findMany({ where: { entryId: open.id, response: 'ACCEPTED' }, select: { userId: true } });
  const inRoom = new Set([...joined.map((j) => j.userId), ...(open.meetingStatus === 'LIVE' ? [open.createdById] : [])]);
  const toRing = [...new Set([open.createdById, ...others])].filter((u) => u !== actor.id && !inRoom.has(u));
  await pushCards(actor.organizationId, { meetingId: open.id });
  return { ...base, ...(await ring(actor, { ...open, urgent: true }, toRing, conversation.id)) };
};

export const startCall = async (actor: ChatUser, input: CallInput, now = new Date()): Promise<CallResult> => {
  if (!videoConfig()) throw new MeetingError(503, 'Calls aren’t set up on this server yet.', 'VIDEO_OFF');
  const { conversation, others } = await whoFor(actor, input);
  if (!others.length) throw new ChatError(400, 'There’s nobody else here to call.');
  if (others.length > CALL_PEOPLE_MAX) throw new ChatError(400, `A call can ring up to ${CALL_PEOPLE_MAX} people. Plan a meeting instead.`);

  if (conversation?.kind === 'MEETING') {
    // A meeting's own chat: while its room is open, "call" means "come to the meeting".
    const meeting = await prisma.calendarEntry.findFirst({ where: { organizationId: actor.organizationId, conversationId: conversation.id }, select: callSelect });
    if (meeting && joinState(meeting, now).canJoin) {
      const rung = await ring(actor, { ...meeting, urgent: input.urgent }, others, conversation.id);
      return { meetingId: meeting.id, title: meeting.title, conversationId: conversation.id, created: false, ...rung };
    }
  }

  if (conversation) {
    const open = await openCallIn(actor.organizationId, conversation.id);
    if (open && stillOpen(open, now)) return joinOpenCall(actor, open, conversation, others, input.urgent);
    if (open) await markEnded(open, now);
  }

  const title = input.title?.trim() || (await defaultTitle(actor, conversation, others));
  let call;
  try {
    call = await prisma.calendarEntry.create({
      data: {
        organizationId: actor.organizationId,
        createdById: actor.id,
        kind: 'MEETING',
        title: title.slice(0, 200),
        instant: true,
        urgent: input.urgent,
        sourceConversationId: conversation?.id ?? null,
        startAt: now,
        endAt: new Date(now.getTime() + CALL_MINUTES * 60_000),
        attendees: { create: others.map((userId) => ({ organizationId: actor.organizationId, userId })) },
      },
      select: callSelect,
    });
  } catch (error) {
    // Two people pressed Call at the same moment: one open call per chat, so join the other's.
    if ((error as { code?: string }).code !== 'P2002' || !conversation) throw error;
    const open = await openCallIn(actor.organizationId, conversation.id);
    if (!open) throw error;
    return joinOpenCall(actor, open, conversation, others, input.urgent);
  }
  if (conversation) await postSkedulaMessage(conversation, { kind: 'CALL', authorId: actor.id, body: call.title, meetingId: call.id });
  const rung = await ring(actor, call, others, conversation?.id ?? null);
  pushCalendarChanged(actor.organizationId, [actor.id, ...others], { action: 'added', entryId: call.id, title: call.title, by: '' });
  return { meetingId: call.id, title: call.title, conversationId: conversation?.id ?? null, created: true, ...rung };
};

/** Rings the people of a call or live meeting who haven't joined yet, again. */
export const ringAgain = async (actor: ChatUser, meetingId: string): Promise<Pick<CallResult, 'ringing' | 'notRung'>> => {
  const m = await visibleMeeting(actor, meetingId);
  if (m.meetingStatus !== 'LIVE') throw new MeetingError(409, 'The room isn’t open.', 'NOT_OPEN');
  const waiting = [m.createdById, ...m.attendees.filter((a) => a.response !== 'ACCEPTED').map((a) => a.user.id)].filter((u) => u !== actor.id && !(u === m.createdById && m.instant));
  if (!waiting.length) return { ringing: [], notRung: [] };
  return ring(actor, m, waiting, m.sourceConversationId);
};
