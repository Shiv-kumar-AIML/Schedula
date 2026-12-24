import crypto from 'crypto';
import type { Prisma, RsvpResponse } from '@prisma/client';
import { AccessToken, RoomServiceClient, WebhookReceiver } from 'livekit-server-sdk';
import { prisma } from '../lib/prisma';
import { emitToUsers } from '../realtime/socket';
import { accessibleConversation, pushCards } from './ChatService';
import { notify } from './NotificationService';

// Meetings (docs/07, D42). A meeting is a Skedula calendar entry of kind MEETING (D28): the
// organiser is its creator, the attendees are its invitees. This adds what a meeting needs on
// top — RSVP, an agenda, its chat, and its own video room (LiveKit). Only the organiser and the
// attendees can see one; anyone else (or another company) gets 404.

export class MeetingError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

export interface MeetingActor {
  id: string;
  organizationId: string;
}

// ─── Video (LiveKit) ────────────────────────────────────────────────────────

/** The room opens this long before the start. */
export const JOIN_EARLY_MS = 15 * 60_000;
/** A meeting nobody joined can still be started this long after its scheduled end. */
export const JOIN_LATE_MS = 60 * 60_000;
/**
 * Only long enough to connect: LiveKit refreshes the token for people already in the room, so a
 * copied ticket can't be replayed later (e.g. after being taken off the invite).
 */
const TOKEN_TTL = '10m';

/**
 * LIVEKIT_URL is what browsers connect to (ws(s)://…); LIVEKIT_HOST is how the API reaches the
 * server (http://livekit:7880 inside Docker; defaults to LIVEKIT_URL over http).
 */
export const videoConfig = () => {
  const url = process.env.LIVEKIT_URL;
  const key = process.env.LIVEKIT_API_KEY;
  const secret = process.env.LIVEKIT_API_SECRET;
  if (!url || !key || !secret) return null;
  const host = process.env.LIVEKIT_HOST || url.replace(/^ws/, 'http');
  return { url, key, secret, host };
};

export const roomNameFor = (meetingId: string) => `skedula-${meetingId}`;
const meetingIdFromRoom = (room: string) => (/^skedula-([0-9a-f-]{36})$/.exec(room) ?? [])[1] ?? null;

// ─── Reading ────────────────────────────────────────────────────────────────

const person = { select: { id: true, firstName: true, lastName: true, avatarUrl: true } } as const;

const meetingInclude = {
  createdBy: person,
  attendees: { select: { response: true, respondedAt: true, user: person }, orderBy: { createdAt: 'asc' } },
  guests: { where: { revokedAt: null }, select: { id: true, name: true, email: true, lastJoinedAt: true }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.CalendarEntryInclude;

export type MeetingRow = Prisma.CalendarEntryGetPayload<{ include: typeof meetingInclude }>;

export const nameOf = (u: { firstName: string | null; lastName: string | null }) => [u.firstName, u.lastName].filter(Boolean).join(' ') || 'Someone';

const mine = (userId: string): Prisma.CalendarEntryWhereInput => ({ OR: [{ createdById: userId }, { attendees: { some: { userId } } }] });

/** The meeting, if this person is its organiser or an attendee. Anything else → 404. */
export const visibleMeeting = async (actor: MeetingActor, id: string) => {
  const row = await prisma.calendarEntry.findFirst({ where: { id, organizationId: actor.organizationId, kind: 'MEETING', ...mine(actor.id) }, include: meetingInclude });
  if (!row) throw new MeetingError(404, 'Meeting not found');
  return row;
};

/** Whether the room can be entered now, and when it opens. */
export const joinState = (m: Pick<MeetingRow, 'startAt' | 'endAt' | 'allDay' | 'meetingStatus'>, now = new Date()) => {
  const opensAt = new Date(m.startAt.getTime() - JOIN_EARLY_MS);
  if (m.allDay) return { canJoin: false, opensAt, reason: 'All-day meetings have no video room.' };
  if (m.meetingStatus === 'ENDED') return { canJoin: false, opensAt, reason: 'This meeting has ended.' };
  if (m.meetingStatus === 'LIVE') return { canJoin: true, opensAt, reason: null };
  if (now < opensAt) return { canJoin: false, opensAt, reason: 'You can join 15 minutes before it starts.' };
  if (now.getTime() > m.endAt.getTime() + JOIN_LATE_MS) return { canJoin: false, opensAt, reason: 'This meeting’s time has passed.' };
  return { canJoin: true, opensAt, reason: null };
};

const toPerson = (u: { id: string; firstName: string | null; lastName: string | null; avatarUrl: string | null }) => ({ userId: u.id, name: nameOf(u), avatarUrl: u.avatarUrl });

export const toMeetingSummary = (m: MeetingRow, viewerId: string, now = new Date()) => {
  const me = m.attendees.find((a) => a.user.id === viewerId);
  const join = joinState(m, now);
  return {
    id: m.id,
    title: m.title,
    start: m.startAt.toISOString(),
    end: m.endAt.toISOString(),
    allDay: m.allDay,
    location: m.location,
    // Urgent: booked over other plans (D45). Instant: a call started now, not planned (D46).
    urgent: m.urgent,
    instant: m.instant,
    status: m.meetingStatus,
    organizer: toPerson(m.createdBy),
    isOrganizer: m.createdById === viewerId,
    myResponse: m.createdById === viewerId ? ('ACCEPTED' as RsvpResponse) : (me?.response ?? 'PENDING'),
    attendeeCount: m.attendees.length + 1,
    going: m.attendees.filter((a) => a.response === 'ACCEPTED').length + 1,
    canJoin: join.canJoin,
    joinOpensAt: join.opensAt.toISOString(),
  };
};

export const toMeetingDetail = (m: MeetingRow, viewerId: string, now = new Date()) => ({
  ...toMeetingSummary(m, viewerId, now),
  notes: m.notes,
  agenda: m.agenda,
  startedAt: m.startedAt,
  endedAt: m.endedAt,
  conversationId: m.conversationId,
  joinBlockedReason: joinState(m, now).reason,
  attendees: m.attendees.map((a) => ({ ...toPerson(a.user), response: a.response })),
  // Guests from outside the company (D43). Their email is only the organiser's to see.
  guests: m.guests.map((g) => ({ id: g.id, name: g.name, ...(m.createdById === viewerId ? { email: g.email, joined: !!g.lastJoinedAt } : {}) })),
});

export type MeetingWhen = 'upcoming' | 'past';

/** Meetings this person is in: upcoming (not over yet, soonest first) or past (latest first). */
export const listMeetings = async (actor: MeetingActor, when: MeetingWhen, now = new Date()) => {
  const timing: Prisma.CalendarEntryWhereInput =
    when === 'upcoming'
      ? { meetingStatus: { not: 'ENDED' }, OR: [{ endAt: { gt: now } }, { meetingStatus: 'LIVE' }] }
      : { OR: [{ endAt: { lte: now }, meetingStatus: { not: 'LIVE' } }, { meetingStatus: 'ENDED' }] };
  const rows = await prisma.calendarEntry.findMany({
    where: { organizationId: actor.organizationId, kind: 'MEETING', AND: [mine(actor.id), timing] },
    include: meetingInclude,
    orderBy: { startAt: when === 'upcoming' ? 'asc' : 'desc' },
    take: 100,
  });
  return rows.map((m) => toMeetingSummary(m, actor.id, now));
};

// ─── Changing ───────────────────────────────────────────────────────────────

export const peopleOf = (m: MeetingRow) => [m.createdById, ...m.attendees.map((a) => a.user.id)];

export const pushMeetingChanged = (m: MeetingRow, extra: Record<string, unknown> = {}) => emitToUsers(m.organizationId, peopleOf(m), 'meeting:changed', { id: m.id, ...extra });

export const setAgenda = async (actor: MeetingActor, id: string, agenda: string | null) => {
  const m = await visibleMeeting(actor, id);
  if (m.createdById !== actor.id) throw new MeetingError(403, 'Only the organiser can change the agenda.', 'NOT_ORGANIZER');
  const row = await prisma.calendarEntry.update({ where: { id: m.id }, data: { agenda }, include: meetingInclude });
  pushMeetingChanged(row);
  return toMeetingDetail(row, actor.id);
};

export const respond = async (actor: MeetingActor, id: string, response: Exclude<RsvpResponse, 'PENDING'>) => {
  const m = await visibleMeeting(actor, id);
  if (m.createdById === actor.id) throw new MeetingError(400, 'You’re the organiser — you’re going.', 'IS_ORGANIZER');
  const before = m.attendees.find((a) => a.user.id === actor.id)?.response;
  await prisma.calendarEntryAttendee.update({ where: { entryId_userId: { entryId: m.id, userId: actor.id } }, data: { response, respondedAt: new Date() } });
  const row = await visibleMeeting(actor, id);
  if (before !== response) {
    const me = row.attendees.find((a) => a.user.id === actor.id)!;
    await notify({
      organizationId: m.organizationId,
      userId: m.createdById,
      kind: 'meeting.rsvp',
      title: m.instant ? `${nameOf(me.user)} ${response === 'ACCEPTED' ? 'is joining your call' : 'can’t take your call right now'}` : `${nameOf(me.user)} ${response === 'ACCEPTED' ? 'is coming to' : 'can’t make'} ${m.title}`,
      entityType: 'CalendarEntry',
      entityId: m.id,
    });
  }
  // Answered (or turned down) on one screen: a call stops ringing on the person's others.
  emitToUsers(m.organizationId, [actor.id], 'call:stopped', { id: m.id });
  pushMeetingChanged(row);
  return toMeetingDetail(row, actor.id);
};

/** The chat a call was started from, if this person can read it (D46). */
const sourceChatOf = async (actor: MeetingActor, m: Pick<MeetingRow, 'instant' | 'sourceConversationId'>) =>
  m.instant && m.sourceConversationId && (await accessibleConversation(actor, m.sourceConversationId)) ? m.sourceConversationId : null;

/** The chat this person sees with the meeting, without making one. */
export const chatOf = async (actor: MeetingActor, m: MeetingRow) => (await sourceChatOf(actor, m)) ?? m.conversationId;

/** …and with one made if there is none. A call from a chat keeps talking in that chat. */
export const ensureChatFor = async (actor: MeetingActor, m: MeetingRow) => (await sourceChatOf(actor, m)) ?? (await ensureMeetingChat(m));

/**
 * The meeting's chat: made the first time it's needed, and its members kept equal to the
 * meeting's people (someone removed from the meeting loses the chat; their messages stay).
 */
export const ensureMeetingChat = async (m: MeetingRow) => {
  const people = peopleOf(m);
  let conversationId = m.conversationId;
  if (!conversationId) {
    const created = await prisma.conversation.create({
      data: { organizationId: m.organizationId, kind: 'MEETING', title: m.title, createdById: m.createdById, members: { create: people.map((userId) => ({ userId })) } },
      select: { id: true },
    });
    // Two people opening it at once: the first link wins, the other chat is dropped.
    const { count } = await prisma.calendarEntry.updateMany({ where: { id: m.id, conversationId: null }, data: { conversationId: created.id } });
    if (count) return created.id;
    await prisma.conversation.delete({ where: { id: created.id } });
    conversationId = (await prisma.calendarEntry.findUniqueOrThrow({ where: { id: m.id }, select: { conversationId: true } })).conversationId!;
  }
  const members = await prisma.conversationMember.findMany({ where: { conversationId }, select: { userId: true, leftAt: true } });
  const want = new Set(people);
  const toAdd = people.filter((u) => !members.some((x) => x.userId === u));
  const toReturn = members.filter((x) => want.has(x.userId) && x.leftAt).map((x) => x.userId);
  const toRemove = members.filter((x) => !want.has(x.userId) && !x.leftAt).map((x) => x.userId);
  if (toAdd.length) await prisma.conversationMember.createMany({ data: toAdd.map((userId) => ({ conversationId: conversationId!, userId })), skipDuplicates: true });
  if (toReturn.length) await prisma.conversationMember.updateMany({ where: { conversationId, userId: { in: toReturn } }, data: { leftAt: null } });
  if (toRemove.length) await prisma.conversationMember.updateMany({ where: { conversationId, userId: { in: toRemove } }, data: { leftAt: new Date() } });
  await prisma.conversation.updateMany({ where: { id: conversationId, title: { not: m.title } }, data: { title: m.title } });
  return conversationId;
};

/** Keeps an existing meeting chat in step after the meeting's people or title changed. */
export const syncMeetingChat = async (organizationId: string, entryId: string) => {
  const m = await prisma.calendarEntry.findFirst({ where: { id: entryId, organizationId, kind: 'MEETING', conversationId: { not: null } }, include: meetingInclude });
  if (m) await ensureMeetingChat(m);
};

export const meetingDetail = async (actor: MeetingActor, id: string) => {
  const m = await visibleMeeting(actor, id);
  const conversationId = await ensureChatFor(actor, m);
  return toMeetingDetail({ ...m, conversationId }, actor.id);
};

/**
 * A ticket into the meeting's video room: a LiveKit token for this person only, for this room
 * only, for a few minutes. The first person in makes the meeting LIVE and the others are told
 * (a call has already rung them). Joining also answers the invite: they're going.
 */
export const joinMeeting = async (actor: MeetingActor, id: string, now = new Date()) => {
  const video = videoConfig();
  if (!video) throw new MeetingError(503, 'Video isn’t set up on this server yet.', 'VIDEO_OFF');
  const m = await visibleMeeting(actor, id);
  const state = joinState(m, now);
  if (!state.canJoin) throw new MeetingError(409, state.reason ?? 'The room isn’t open.', 'NOT_OPEN');
  const me = m.createdById === actor.id ? m.createdBy : m.attendees.find((a) => a.user.id === actor.id)!.user;

  const token = new AccessToken(video.key, video.secret, { identity: actor.id, name: nameOf(me), ttl: TOKEN_TTL, metadata: JSON.stringify({ avatarUrl: me.avatarUrl }) });
  token.addGrant({ room: roomNameFor(m.id), roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true });

  // The room exists only because an allowed person asked for it (LiveKit's auto_create is off),
  // so an old ticket can't bring back a room that was closed.
  try {
    await new RoomServiceClient(video.host, video.key, video.secret).createRoom({ name: roomNameFor(m.id), emptyTimeout: 300, departureTimeout: 20 });
  } catch {
    throw new MeetingError(503, 'The video server isn’t answering. Try again in a moment.', 'VIDEO_DOWN');
  }

  const { count: started } = await prisma.calendarEntry.updateMany({ where: { id: m.id, meetingStatus: 'SCHEDULED' }, data: { meetingStatus: 'LIVE', startedAt: now } });
  const { count: answered } = await prisma.calendarEntryAttendee.updateMany({ where: { entryId: m.id, userId: actor.id, response: { not: 'ACCEPTED' } }, data: { response: 'ACCEPTED', respondedAt: now } });
  emitToUsers(m.organizationId, [actor.id], 'call:stopped', { id: m.id });
  if (started) {
    const others = peopleOf(m).filter((u) => u !== actor.id && !m.instant);
    await Promise.all(
      others.map((userId) =>
        notify({ organizationId: m.organizationId, userId, kind: 'meeting.started', title: `${nameOf(me)} started ${m.title}`, body: 'Join from Meetings.', entityType: 'CalendarEntry', entityId: m.id }),
      ),
    );
    pushMeetingChanged(m, { status: 'LIVE' });
  } else if (answered) pushMeetingChanged(m);
  if (started || answered) await pushCards(m.organizationId, { meetingId: m.id });
  const conversationId = await ensureChatFor(actor, m);
  return { url: video.url, token: await token.toJwt(), room: roomNameFor(m.id), identity: actor.id, conversationId, title: m.title };
};

export const closeRoom = async (meetingId: string) => {
  const video = videoConfig();
  if (!video) return;
  // Best effort: everyone is disconnected; a room that's already gone is fine.
  await new RoomServiceClient(video.host, video.key, video.secret).deleteRoom(roomNameFor(meetingId)).catch(() => undefined);
};

/** Disconnects people taken off a meeting from its room (best effort; their ticket is short-lived). */
export const removeFromRoom = async (meetingId: string, userIds: string[]) => {
  const video = videoConfig();
  if (!video || !userIds.length) return;
  const rooms = new RoomServiceClient(video.host, video.key, video.secret);
  await Promise.all(userIds.map((id) => rooms.removeParticipant(roomNameFor(meetingId), id).catch(() => undefined)));
};

/**
 * Marks a meeting over. A call's planned end was only a guess, so it becomes the real one: the
 * calendar shows how long it took and nobody stays "busy" for the rest of it.
 */
export const markEnded = async (m: Pick<MeetingRow, 'id' | 'instant' | 'startAt' | 'startedAt'>, now: Date) => {
  const { count } = await prisma.calendarEntry.updateMany({
    where: { id: m.id, meetingStatus: { not: 'ENDED' } },
    data: { meetingStatus: 'ENDED', startedAt: m.startedAt ?? now, endedAt: now, ...(m.instant ? { endAt: new Date(Math.max(now.getTime(), m.startAt.getTime() + 60_000)) } : {}) },
  });
  return count > 0;
};

/** The organiser ends the meeting for everyone. Nobody can rejoin; the chat stays. */
export const endMeeting = async (actor: MeetingActor, id: string, now = new Date()) => {
  const m = await visibleMeeting(actor, id);
  if (m.createdById !== actor.id) throw new MeetingError(403, 'Only the organiser can end the meeting for everyone.', 'NOT_ORGANIZER');
  if (m.meetingStatus === 'ENDED') return toMeetingDetail(m, actor.id, now);
  await markEnded(m, now);
  await closeRoom(m.id);
  const row = await visibleMeeting(actor, id);
  pushMeetingChanged(row, { status: 'ENDED' });
  await pushCards(m.organizationId, { meetingId: m.id });
  return toMeetingDetail(row, actor.id, now);
};

/** Whether this room identity may be in this meeting's room right now (D42/D43). */
export const stillAllowed = async (meetingId: string, identity: string) => {
  if (identity.startsWith('guest:')) {
    const guest = await prisma.meetingGuest.findFirst({ where: { id: identity.slice(6), entryId: meetingId, revokedAt: null, entry: { meetingStatus: { not: 'ENDED' } } }, select: { id: true } });
    return !!guest;
  }
  const entry = await prisma.calendarEntry.findFirst({
    where: { id: meetingId, kind: 'MEETING', meetingStatus: { not: 'ENDED' }, OR: [{ createdById: identity }, { attendees: { some: { userId: identity } } }] },
    select: { organizationId: true },
  });
  if (!entry) return false;
  // …and still an active member of that company.
  const membership = await prisma.organizationMembership.findUnique({ where: { organizationId_userId: { organizationId: entry.organizationId, userId: identity } }, select: { isActive: true } });
  return !!membership?.isActive;
};

/**
 * LiveKit's webhooks (signed with our API secret). When the last person leaves, LiveKit closes
 * the room (`room_finished`). After the meeting's scheduled end that ENDS it; before, the room
 * simply closed (someone's connection failed, everyone stepped out) — the meeting goes back to
 * SCHEDULED and can be joined again. Only the organiser's End for everyone ends it early. A call
 * (D46) is over as soon as its room is empty. Unknown rooms are ignored.
 */
export const handleVideoWebhook = async (rawBody: string, authHeader: string | undefined) => {
  const video = videoConfig();
  if (!video) throw new MeetingError(503, 'Video is off.');
  let event;
  try {
    event = await new WebhookReceiver(video.key, video.secret).receive(rawBody, authHeader);
  } catch {
    throw new MeetingError(401, 'Bad signature.');
  }
  const id = event.room?.name ? meetingIdFromRoom(event.room.name) : null;
  if (!id) return false;
  if (event.event === 'participant_joined' && event.participant?.identity) {
    // A ticket lives 10 minutes: someone removed after getting one could still connect with it.
    // So every arrival is checked against the meeting as it is NOW, and removed if not allowed.
    if (!(await stillAllowed(id, event.participant.identity))) {
      await removeFromRoom(id, [event.participant.identity]);
      return false;
    }
    return true;
  }
  if (event.event !== 'room_finished') return false;
  return roomClosed(id);
};

/** The room is empty and gone: the meeting is over, or just waiting to be joined again. */
const roomClosed = async (id: string, now = new Date()) => {
  const m = await prisma.calendarEntry.findUnique({ where: { id }, include: meetingInclude });
  if (!m || m.kind !== 'MEETING' || m.meetingStatus !== 'LIVE') return false;
  const over = m.instant || m.endAt <= now;
  const done = over
    ? await markEnded(m, now)
    : (await prisma.calendarEntry.updateMany({ where: { id, meetingStatus: 'LIVE' }, data: { meetingStatus: 'SCHEDULED' } })).count > 0;
  if (done) {
    pushMeetingChanged(m, { status: over ? 'ENDED' : 'SCHEDULED' });
    await pushCards(m.organizationId, { meetingId: id });
  }
  return done;
};

/** A call nobody ever joined is closed after this long. */
const UNJOINED_CALL_MS = 10 * 60_000;

/**
 * Maintenance: a meeting still LIVE although its room is gone (a missed webhook), and calls nobody
 * joined. Safe to repeat; when the video server can't be asked, live rooms are left alone.
 */
export const closeEmptyMeetings = async (now = new Date()) => {
  let closed = 0;
  const unanswered = await prisma.calendarEntry.findMany({ where: { instant: true, meetingStatus: 'SCHEDULED', startAt: { lt: new Date(now.getTime() - UNJOINED_CALL_MS) } }, include: meetingInclude, take: 200 });
  for (const m of unanswered) {
    if (!(await markEnded(m, now))) continue;
    closed += 1;
    pushMeetingChanged(m, { status: 'ENDED' });
    await pushCards(m.organizationId, { meetingId: m.id });
  }
  const video = videoConfig();
  if (!video) return closed;
  // Two minutes' grace: the room may be about to be made.
  const live = await prisma.calendarEntry.findMany({ where: { meetingStatus: 'LIVE', updatedAt: { lt: new Date(now.getTime() - 2 * 60_000) } }, select: { id: true }, take: 200 });
  if (!live.length) return closed;
  let open: Set<string>;
  try {
    open = new Set((await new RoomServiceClient(video.host, video.key, video.secret).listRooms(live.map((m) => roomNameFor(m.id)))).map((r) => r.name));
  } catch {
    return closed;
  }
  for (const m of live) if (!open.has(roomNameFor(m.id)) && (await roomClosed(m.id, now))) closed += 1;
  return closed;
};

// ─── Guests (D43) ───────────────────────────────────────────────────────────
// Someone outside the company, invited by the organiser to the video room only. Their link is
// `/join/<token>`; only the token's hash is stored, so the link is shown once. A guest can enter
// only while a member has the meeting LIVE, under the name the organiser gave them + "(guest)".

export const GUEST_LIMIT = 20;
const hashGuestToken = (raw: string) => crypto.createHash('sha256').update(raw).digest('hex');
const guestLink = (raw: string) => `${(process.env.PUBLIC_WEB_URL || 'http://localhost:4051').replace(/\/+$/, '')}/join/${raw}`;
export const guestIdentity = (guestId: string) => `guest:${guestId}`;

const organiserMeeting = async (actor: MeetingActor, id: string) => {
  const m = await visibleMeeting(actor, id);
  if (m.createdById !== actor.id) throw new MeetingError(403, 'Only the organiser can invite or remove guests.', 'NOT_ORGANIZER');
  return m;
};

export const addGuest = async (actor: MeetingActor, id: string, input: { name: string; email: string | null }, now = new Date()) => {
  const m = await organiserMeeting(actor, id);
  if (m.allDay) throw new MeetingError(400, 'All-day meetings have no video room to invite guests to.', 'NO_ROOM');
  if (m.meetingStatus === 'ENDED' || now.getTime() > m.endAt.getTime() + JOIN_LATE_MS) throw new MeetingError(409, 'This meeting is over.', 'ENDED');
  if (m.guests.length >= GUEST_LIMIT) throw new MeetingError(400, `A meeting can have up to ${GUEST_LIMIT} guests.`, 'TOO_MANY');
  const raw = crypto.randomBytes(32).toString('base64url');
  const guest = await prisma.meetingGuest.create({
    data: { organizationId: actor.organizationId, entryId: m.id, invitedById: actor.id, name: input.name, email: input.email, tokenHash: hashGuestToken(raw) },
    select: { id: true, name: true, email: true },
  });
  pushMeetingChanged(m);
  return { guest, link: guestLink(raw) };
};

export const removeGuest = async (actor: MeetingActor, id: string, guestId: string) => {
  const m = await organiserMeeting(actor, id);
  const guest = await prisma.meetingGuest.findFirst({ where: { id: guestId, entryId: m.id, organizationId: actor.organizationId }, select: { id: true, revokedAt: true } });
  if (!guest) throw new MeetingError(404, 'Guest not found');
  if (!guest.revokedAt) await prisma.meetingGuest.updateMany({ where: { id: guest.id, revokedAt: null }, data: { revokedAt: new Date() } });
  // Always kick, even when already removed (a repeat makes sure); the join check below covers a
  // ticket handed out just before the removal and used just after it.
  await removeFromRoom(m.id, [guestIdentity(guest.id)]);
  pushMeetingChanged(m);
};

/** The guest and their meeting, from the link. Unknown or removed → 404; over → 410. */
const guestByToken = async (raw: string, now = new Date()) => {
  const guest = await prisma.meetingGuest.findUnique({
    where: { tokenHash: hashGuestToken(raw) },
    include: { entry: { select: { id: true, title: true, startAt: true, endAt: true, allDay: true, meetingStatus: true, kind: true, createdBy: person, organization: { select: { name: true } } } } },
  });
  if (!guest || guest.revokedAt || guest.entry.kind !== 'MEETING') throw new MeetingError(404, 'This link isn’t valid. Ask the person who invited you for a new one.', 'NOT_FOUND');
  const e = guest.entry;
  if (e.meetingStatus === 'ENDED' || now.getTime() > e.endAt.getTime() + JOIN_LATE_MS) throw new MeetingError(410, 'This meeting has ended.', 'ENDED');
  return guest;
};

/** What the guest's page shows before they join. */
export const guestView = async (raw: string, now = new Date()) => {
  const g = await guestByToken(raw, now);
  return {
    guestName: g.name,
    title: g.entry.title,
    start: g.entry.startAt.toISOString(),
    end: g.entry.endAt.toISOString(),
    organizer: nameOf(g.entry.createdBy),
    company: g.entry.organization.name,
    status: g.entry.meetingStatus,
    canJoin: g.entry.meetingStatus === 'LIVE',
  };
};

/** A guest's ticket: this room only, as "<name> (guest)", 10 minutes to connect, no data channel. */
export const guestJoin = async (raw: string, now = new Date()) => {
  const video = videoConfig();
  if (!video) throw new MeetingError(503, 'Video isn’t set up on this server yet.', 'VIDEO_OFF');
  const g = await guestByToken(raw, now);
  if (g.entry.meetingStatus !== 'LIVE') throw new MeetingError(409, `Waiting for ${nameOf(g.entry.createdBy)} to start the meeting.`, 'WAITING');
  const token = new AccessToken(video.key, video.secret, { identity: guestIdentity(g.id), name: `${g.name} (guest)`, ttl: TOKEN_TTL, metadata: JSON.stringify({ guest: true }) });
  token.addGrant({ room: roomNameFor(g.entry.id), roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: false });
  await prisma.meetingGuest.update({ where: { id: g.id }, data: { lastJoinedAt: now } });
  return { url: video.url, token: await token.toJwt(), room: roomNameFor(g.entry.id), identity: guestIdentity(g.id), title: g.entry.title };
};
