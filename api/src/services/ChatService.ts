import type { ConversationKind, MessageKind, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { emitToUsers } from '../realtime/socket';
import { approvalSelect, toApprovalDto } from './approvalTypes';
import { deleteFile } from './StorageService';

// Team chat (docs/14_TEAM_CHAT.md). Three kinds of conversation, one access rule each:
//   TEAM   — the team's channel. You're in it exactly while you're in the team (TeamMembership).
//   DIRECT — two people. GROUP — a named set of people. Both: an active ConversationMember row.
// Everything is scoped by organizationId; a conversation from another workspace — or one you
// can't access — reads as "not found" (404), never "forbidden".

export interface ChatUser {
  id: string;
  organizationId: string;
}

const personSelect = { id: true, firstName: true, lastName: true, email: true, avatarUrl: true } as const;

type PersonRow = { id: string; firstName: string; lastName: string; email: string; avatarUrl: string | null };

const toPerson = (u: PersonRow) => ({
  userId: u.id,
  name: [u.firstName, u.lastName].filter(Boolean).join(' '),
  email: u.email,
  avatarUrl: u.avatarUrl,
});

export type ChatPerson = ReturnType<typeof toPerson>;

const conversationCore = {
  id: true,
  organizationId: true,
  kind: true,
  teamId: true,
  title: true,
} as const;

export type ConversationCore = { id: string; organizationId: string; kind: ConversationKind; teamId: string | null; title: string | null };

// ─── Access ─────────────────────────────────────────────────────────────────

/** The conversation if this user may read and write it right now, else null. */
export const accessibleConversation = async (user: ChatUser, conversationId: string): Promise<ConversationCore | null> => {
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, organizationId: user.organizationId },
    select: conversationCore,
  });
  if (!conversation) return null;
  if (conversation.kind === 'TEAM') {
    const inTeam = await prisma.teamMembership.findUnique({
      where: { teamId_userId: { teamId: conversation.teamId!, userId: user.id } },
      select: { id: true },
    });
    return inTeam ? conversation : null;
  }
  const member = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId: user.id } },
    select: { leftAt: true },
  });
  return member && !member.leftAt ? conversation : null;
};

/** Everyone who should receive this conversation's events: current members who are still
 *  active in the workspace. */
export const recipientIds = async (conversation: ConversationCore): Promise<string[]> => {
  const ids =
    conversation.kind === 'TEAM'
      ? (await prisma.teamMembership.findMany({ where: { teamId: conversation.teamId! }, select: { userId: true } })).map((m) => m.userId)
      : (await prisma.conversationMember.findMany({ where: { conversationId: conversation.id, leftAt: null }, select: { userId: true } })).map((m) => m.userId);
  if (!ids.length) return [];
  const active = await prisma.organizationMembership.findMany({
    where: { organizationId: conversation.organizationId, userId: { in: ids }, isActive: true, user: { isActive: true } },
    select: { userId: true },
  });
  return active.map((m) => m.userId);
};

/** For the socket's typing relay: recipients if the user has access, else null. */
export const typingRecipients = async (user: ChatUser, conversationId: string) => {
  const conversation = await accessibleConversation(user, conversationId);
  return conversation ? recipientIds(conversation) : null;
};

// ─── Conversation list ──────────────────────────────────────────────────────

/** Every team the user is in gets its channel (created on first need — no backfill job). */
export const ensureTeamChannels = async (user: ChatUser) => {
  const missing = await prisma.team.findMany({
    where: { organizationId: user.organizationId, members: { some: { userId: user.id } }, conversation: null },
    select: { id: true },
  });
  if (!missing.length) return;
  await prisma.conversation.createMany({
    data: missing.map((t) => ({ organizationId: user.organizationId, kind: 'TEAM' as const, teamId: t.id })),
    skipDuplicates: true,
  });
};

const visibleWhere = (user: ChatUser): Prisma.ConversationWhereInput => ({
  organizationId: user.organizationId,
  OR: [
    { kind: 'TEAM', team: { members: { some: { userId: user.id } } } },
    { kind: { in: ['DIRECT', 'GROUP', 'MEETING'] }, members: { some: { userId: user.id, leftAt: null } } },
  ],
});

const summarySelect = {
  ...conversationCore,
  lastMessageAt: true,
  lastMessagePreview: true,
  lastMessageAuthorId: true,
  createdAt: true,
  team: { select: { id: true, name: true, description: true, _count: { select: { members: true } } } },
  meeting: { select: { id: true, startAt: true } },
  members: {
    where: { leftAt: null },
    select: { userId: true, createdAt: true, user: { select: { ...personSelect, isActive: true } } },
    take: 50,
  },
} as const;

type SummaryRow = Prisma.ConversationGetPayload<{ select: typeof summarySelect }>;

const buildSummaries = async (user: ChatUser, rows: SummaryRow[]) => {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const teamIds = rows.filter((r) => r.teamId).map((r) => r.teamId!);
  const authorIds = [...new Set(rows.map((r) => r.lastMessageAuthorId).filter((id): id is string => !!id))];

  const [readRows, teamRows, authors] = await Promise.all([
    prisma.conversationMember.findMany({ where: { userId: user.id, conversationId: { in: ids } }, select: { conversationId: true, lastReadAt: true, createdAt: true } }),
    prisma.teamMembership.findMany({ where: { userId: user.id, teamId: { in: teamIds } }, select: { teamId: true, role: true, createdAt: true } }),
    prisma.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, firstName: true, lastName: true } }),
  ]);
  const readBy = new Map(readRows.map((r) => [r.conversationId, r]));
  const teamBy = new Map(teamRows.map((r) => [r.teamId, r]));
  const authorBy = new Map(authors.map((a) => [a.id, [a.firstName, a.lastName].filter(Boolean).join(' ')]));

  // Unread = others' messages after my read mark (or since I joined, if I never opened it).
  const since = (row: SummaryRow) =>
    readBy.get(row.id)?.lastReadAt ?? (row.teamId ? teamBy.get(row.teamId)?.createdAt : readBy.get(row.id)?.createdAt) ?? row.createdAt;
  const unread = await Promise.all(
    rows.map((row) =>
      row.lastMessageAt && row.lastMessageAt > since(row) && row.lastMessageAuthorId !== user.id
        ? // Pimon's reply carries the asker as author, but it's news to them too.
          prisma.message.count({ where: { conversationId: row.id, createdAt: { gt: since(row) }, OR: [{ authorId: { not: user.id } }, { kind: 'PIMON' }], deletedAt: null } })
        : Promise.resolve(0),
    ),
  );

  return rows.map((row, i) => {
    const others = row.members.filter((m) => m.userId !== user.id).map((m) => ({ ...toPerson(m.user), isActive: m.user.isActive }));
    return {
      id: row.id,
      kind: row.kind,
      title: row.kind === 'TEAM' ? row.team!.name : row.kind === 'DIRECT' ? null : row.title,
      team: row.team
        ? { id: row.team.id, name: row.team.name, description: row.team.description, memberCount: row.team._count.members, myRole: teamBy.get(row.team.id)?.role ?? null }
        : null,
      // MEETING: the meeting this chat belongs to (open it from the chat).
      meeting: row.meeting ? { id: row.meeting.id, start: row.meeting.startAt } : null,
      // DIRECT: the other person. GROUP: everyone else. TEAM: empty (see the team).
      members: row.kind === 'TEAM' ? [] : others,
      memberCount: row.kind === 'TEAM' ? row.team!._count.members : row.members.length,
      lastMessageAt: row.lastMessageAt,
      lastMessagePreview: row.lastMessagePreview,
      lastMessageAuthor: row.lastMessageAuthorId ? { userId: row.lastMessageAuthorId, name: authorBy.get(row.lastMessageAuthorId) ?? '' } : null,
      unreadCount: unread[i]!,
      lastReadAt: readBy.get(row.id)?.lastReadAt ?? null,
      createdAt: row.createdAt,
    };
  });
};

export type ConversationSummary = Awaited<ReturnType<typeof buildSummaries>>[number];

export const listConversations = async (user: ChatUser) => {
  await ensureTeamChannels(user);
  const rows = await prisma.conversation.findMany({
    // A meeting's chat is listed once someone writes in it; until then it lives on the meeting.
    where: { AND: [visibleWhere(user), { NOT: { kind: 'MEETING', lastMessageAt: null } }] },
    select: summarySelect,
    orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
  });
  return buildSummaries(user, rows);
};

export const conversationSummary = async (user: ChatUser, conversationId: string) => {
  const row = await prisma.conversation.findFirst({ where: { ...visibleWhere(user), id: conversationId }, select: summarySelect });
  return row ? (await buildSummaries(user, [row]))[0]! : null;
};

/** Members with their read marks — for the details panel and "Seen" in direct messages. */
export const conversationMembers = async (conversation: ConversationCore) => {
  const reads = await prisma.conversationMember.findMany({
    where: { conversationId: conversation.id },
    select: { userId: true, lastReadAt: true, leftAt: true },
  });
  const readBy = new Map(reads.map((r) => [r.userId, r]));
  if (conversation.kind === 'TEAM') {
    const rows = await prisma.teamMembership.findMany({
      where: { teamId: conversation.teamId! },
      orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
      select: { role: true, user: { select: { ...personSelect, isActive: true } } },
    });
    return rows.map((r) => ({ ...toPerson(r.user), isActive: r.user.isActive, role: r.role as string, lastReadAt: readBy.get(r.user.id)?.lastReadAt ?? null }));
  }
  const rows = await prisma.conversationMember.findMany({
    where: { conversationId: conversation.id, leftAt: null },
    orderBy: { createdAt: 'asc' },
    select: { lastReadAt: true, user: { select: { ...personSelect, isActive: true } } },
  });
  return rows.map((r) => ({ ...toPerson(r.user), isActive: r.user.isActive, role: 'MEMBER', lastReadAt: r.lastReadAt }));
};

// ─── Starting conversations ─────────────────────────────────────────────────

/** Which of these ids are active members of the workspace. */
export const activeMemberIds = async (organizationId: string, userIds: string[]) =>
  (
    await prisma.organizationMembership.findMany({
      where: { organizationId, userId: { in: userIds }, isActive: true, user: { isActive: true } },
      select: { userId: true },
    })
  ).map((m) => m.userId);

export const directKeyFor = (a: string, b: string) => [a, b].sort().join(':');

/** The one conversation between two people — created on first use. */
export const getOrCreateDirect = async (user: ChatUser, otherUserId: string) => {
  const directKey = directKeyFor(user.id, otherUserId);
  const where = { organizationId_directKey: { organizationId: user.organizationId, directKey } };
  const existing = await prisma.conversation.findUnique({ where, select: { id: true } });
  if (existing) return { id: existing.id, created: false };
  try {
    const created = await prisma.conversation.create({
      data: {
        organizationId: user.organizationId,
        kind: 'DIRECT',
        directKey,
        createdById: user.id,
        members: { create: [{ userId: user.id }, { userId: otherUserId }] },
      },
      select: { id: true },
    });
    return { id: created.id, created: true };
  } catch (error) {
    // Both people opened the chat at the same moment: the unique key let one win.
    if ((error as { code?: string }).code === 'P2002') {
      const winner = await prisma.conversation.findUnique({ where, select: { id: true } });
      if (winner) return { id: winner.id, created: false };
    }
    throw error;
  }
};

export const createGroup = (user: ChatUser, title: string | null, memberIds: string[]) =>
  prisma.conversation.create({
    data: {
      organizationId: user.organizationId,
      kind: 'GROUP',
      title,
      createdById: user.id,
      members: { create: [user.id, ...memberIds].map((userId) => ({ userId })) },
    },
    select: { id: true },
  });

// ─── Messages ───────────────────────────────────────────────────────────────

export const MESSAGE_MAX_LENGTH = 4000;
export const MAX_ATTACHMENTS_PER_MESSAGE = 10;

const attachmentSelect = { id: true, fileName: true, mimeType: true, sizeBytes: true, createdAt: true } as const;

export const messageSelect = {
  id: true,
  conversationId: true,
  kind: true,
  body: true,
  pimonStatus: true,
  sources: true,
  createdAt: true,
  editedAt: true,
  deletedAt: true,
  author: { select: personSelect },
  approval: { select: approvalSelect },
  meeting: {
    select: {
      id: true, title: true, startAt: true, endAt: true, allDay: true, instant: true, urgent: true, meetingStatus: true, startedAt: true, endedAt: true, createdById: true,
      attendees: { select: { userId: true, response: true } },
    },
  },
  attachments: { select: attachmentSelect, orderBy: { createdAt: 'asc' } },
  reactions: { select: { emoji: true, userId: true }, orderBy: { createdAt: 'asc' } },
  replyTo: { select: { id: true, kind: true, body: true, deletedAt: true, author: { select: { id: true, firstName: true, lastName: true } }, attachments: { select: { fileName: true }, take: 1 } } },
} as const;

type MessageRow = Prisma.MessageGetPayload<{ select: typeof messageSelect }>;

export const summarizeReactions = (rows: { emoji: string; userId: string }[]) => {
  const byEmoji = new Map<string, string[]>();
  for (const r of rows) byEmoji.set(r.emoji, [...(byEmoji.get(r.emoji) ?? []), r.userId]);
  return [...byEmoji].map(([emoji, userIds]) => ({ emoji, count: userIds.length, userIds }));
};

const snippet = (text: string, max = 140) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

/** A call or meeting posted in the chat: enough to show its state and join or open it. */
const toCallDto = (e: NonNullable<MessageRow['meeting']>) => ({
  id: e.id,
  title: e.title,
  instant: e.instant,
  urgent: e.urgent,
  status: e.meetingStatus,
  start: e.startAt,
  end: e.endAt,
  allDay: e.allDay,
  startedAt: e.startedAt,
  endedAt: e.endedAt,
  /** Someone besides the caller joined. */
  answered: e.attendees.some((a) => a.response === 'ACCEPTED'),
  peopleIds: [e.createdById, ...e.attendees.map((a) => a.userId)],
});

export const toMessageDto = (m: MessageRow) => {
  const deleted = !!m.deletedAt;
  return {
    id: m.id,
    conversationId: m.conversationId,
    kind: m.kind,
    // PIMON: `author` is the person who asked. CALL: the person who started it.
    author: toPerson(m.author),
    pimon:
      m.kind === 'PIMON'
        ? { status: m.pimonStatus ?? 'ANSWERED', sources: deleted ? [] : (m.sources as unknown as PimonSource[]), approval: !deleted && m.approval ? toApprovalDto(m.approval) : null }
        : null,
    // null on a CALL message = that meeting was removed.
    call: m.kind === 'CALL' && !deleted && m.meeting ? toCallDto(m.meeting) : null,
    body: deleted ? '' : m.body,
    createdAt: m.createdAt,
    editedAt: m.editedAt,
    deleted,
    attachments: deleted ? [] : m.attachments,
    reactions: deleted ? [] : summarizeReactions(m.reactions),
    replyTo: m.replyTo
      ? {
          id: m.replyTo.id,
          authorName: m.replyTo.kind === 'PIMON' ? 'Pimon' : [m.replyTo.author.firstName, m.replyTo.author.lastName].filter(Boolean).join(' '),
          authorId: m.replyTo.author.id,
          snippet: m.replyTo.deletedAt ? '' : snippet(m.replyTo.body || (m.replyTo.attachments[0] ? `📎 ${m.replyTo.attachments[0].fileName}` : ''), 120),
          deleted: !!m.replyTo.deletedAt,
        }
      : null,
  };
};

export type MessageDto = ReturnType<typeof toMessageDto>;

export const listMessages = async (conversationId: string, opts: { before?: string; limit: number }) => {
  if (opts.before) {
    const cursor = await prisma.message.findFirst({ where: { id: opts.before, conversationId }, select: { id: true } });
    if (!cursor) return { messages: [], hasMore: false };
  }
  const rows = await prisma.message.findMany({
    where: { conversationId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: opts.limit + 1,
    ...(opts.before ? { cursor: { id: opts.before }, skip: 1 } : {}),
    select: messageSelect,
  });
  const hasMore = rows.length > opts.limit;
  return { messages: rows.slice(0, opts.limit).reverse().map(toMessageDto), hasMore };
};

const previewFor = (body: string, attachments: { fileName: string }[], kind: MessageKind = 'TEXT') => {
  if (kind === 'PIMON') return snippet(`Pimon: ${body.replace(/\s*\[\d{1,3}\]/g, '') || '…'}`);
  if (body.trim()) return snippet(body);
  if (attachments.length === 1) return `📎 ${attachments[0]!.fileName}`;
  if (attachments.length > 1) return `📎 ${attachments.length} files`;
  return '';
};

/** Keeps the list's denormalized "last message" in step after an edit or delete. */
export const refreshLastMessage = async (conversationId: string) => {
  const latest = await prisma.message.findFirst({
    where: { conversationId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { kind: true, body: true, authorId: true, createdAt: true, deletedAt: true, attachments: { select: { fileName: true } } },
  });
  await prisma.conversation.update({
    where: { id: conversationId },
    data: latest
      ? {
          lastMessageAt: latest.createdAt,
          lastMessageAuthorId: latest.kind === 'PIMON' ? null : latest.authorId,
          lastMessagePreview: latest.deletedAt ? 'Message deleted' : previewFor(latest.body, latest.attachments, latest.kind),
        }
      : { lastMessageAt: null, lastMessageAuthorId: null, lastMessagePreview: null },
  });
};

export class ChatError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export const sendMessage = async (
  user: ChatUser,
  conversation: ConversationCore,
  input: { body: string; attachmentIds: string[]; replyToId?: string | null },
) => {
  const body = input.body.trim();
  const attachmentIds = [...new Set(input.attachmentIds)];
  if (!body && !attachmentIds.length) throw new ChatError(400, 'Write a message or attach a file.');

  if (input.replyToId) {
    const target = await prisma.message.findFirst({ where: { id: input.replyToId, conversationId: conversation.id }, select: { id: true } });
    if (!target) throw new ChatError(400, 'The message you replied to no longer exists.');
  }

  return prisma.$transaction(async (tx) => {
    // Files must be ones this user uploaded to THIS conversation and not yet sent.
    const files = attachmentIds.length
      ? await tx.messageAttachment.findMany({
          where: { id: { in: attachmentIds }, conversationId: conversation.id, uploadedById: user.id, messageId: null },
          select: { id: true, fileName: true },
        })
      : [];
    if (files.length !== attachmentIds.length) throw new ChatError(400, 'One of the files is no longer available. Upload it again.');

    const created = await tx.message.create({
      data: { organizationId: user.organizationId, conversationId: conversation.id, authorId: user.id, body, replyToId: input.replyToId ?? null },
      select: { id: true, createdAt: true },
    });
    if (files.length) {
      await tx.messageAttachment.updateMany({ where: { id: { in: files.map((f) => f.id) } }, data: { messageId: created.id } });
    }
    await tx.conversation.update({
      where: { id: conversation.id },
      data: { lastMessageAt: created.createdAt, lastMessageAuthorId: user.id, lastMessagePreview: previewFor(body, files) },
    });
    // Your own message means you've read everything up to it.
    await tx.conversationMember.upsert({
      where: { conversationId_userId: { conversationId: conversation.id, userId: user.id } },
      create: { conversationId: conversation.id, userId: user.id, lastReadAt: created.createdAt },
      update: { lastReadAt: created.createdAt },
    });
    const message = await tx.message.findUniqueOrThrow({ where: { id: created.id }, select: messageSelect });
    return toMessageDto(message);
  });
};

/** A message in a conversation the user can access, or null. */
export const accessibleMessage = async (user: ChatUser, messageId: string) => {
  const message = await prisma.message.findFirst({
    where: { id: messageId, organizationId: user.organizationId },
    select: { id: true, conversationId: true, authorId: true, kind: true, deletedAt: true },
  });
  if (!message) return null;
  const conversation = await accessibleConversation(user, message.conversationId);
  return conversation ? { message, conversation } : null;
};

// ─── Messages Skedula writes: Pimon's replies and call cards ─────────────────

/** Where a fact in Pimon's reply came from (same shape as a meeting answer's, D44). */
export interface PimonSource {
  n: number;
  kind: 'meeting' | 'chat' | 'document';
  documentId?: string;
  fileName?: string;
  page?: number | null;
  quote: string;
  meetingId?: string;
}

/** Everyone's screens get the message (and the list its latest line). */
export const pushMessage = async (conversation: ConversationCore, message: MessageDto, event: 'message:new' | 'message:updated', clientId: string | null = null) => {
  const summary = await prisma.conversation.findUnique({ where: { id: conversation.id }, select: { lastMessageAt: true, lastMessagePreview: true, lastMessageAuthorId: true } });
  const { lastMessageAuthorId, ...last } = summary ?? { lastMessageAt: null, lastMessagePreview: null, lastMessageAuthorId: null };
  emitToUsers(conversation.organizationId, await recipientIds(conversation), event, {
    conversationId: conversation.id,
    message,
    clientId,
    conversation: {
      id: conversation.id,
      kind: conversation.kind,
      ...last,
      lastMessageAuthor: lastMessageAuthorId === message.author.userId ? { userId: message.author.userId, name: message.author.name } : null,
    },
  });
};

/** Adds a PIMON or CALL message and shows it to everyone in the chat. */
export const postSkedulaMessage = async (
  conversation: ConversationCore,
  data: { authorId: string; body: string; replyToId?: string | null } & ({ kind: 'PIMON'; pimonStatus: 'PENDING' | 'ANSWERED' | 'FAILED' } | { kind: 'CALL'; meetingId: string }),
) => {
  const { id } = await prisma.message.create({ data: { organizationId: conversation.organizationId, conversationId: conversation.id, ...data }, select: { id: true } });
  await refreshLastMessage(conversation.id);
  const message = await loadMessageDto(id);
  await pushMessage(conversation, message, 'message:new');
  return message;
};

/** A message changed on the server (Pimon answered, a proposal was decided, a call ended). */
export const pushMessageUpdate = async (organizationId: string, messageId: string) => {
  const row = await prisma.message.findFirst({ where: { id: messageId, organizationId, deletedAt: null }, select: { ...messageSelect, conversation: { select: conversationCore } } });
  if (!row) return;
  await pushMessage(row.conversation, toMessageDto(row), 'message:updated');
};

/** The cards showing this meeting, or this proposal, follow its state. Best effort. */
export const pushCards = async (organizationId: string, about: { meetingId: string } | { approvalId: string }) => {
  try {
    const cards = await prisma.message.findMany({ where: { organizationId, ...about, deletedAt: null }, select: { id: true } });
    for (const card of cards) await pushMessageUpdate(organizationId, card.id);
  } catch (error) {
    console.error('Chat card update failed (non-fatal):', error);
  }
};

export const loadMessageDto = async (id: string) => toMessageDto(await prisma.message.findUniqueOrThrow({ where: { id }, select: messageSelect }));

export const softDeleteMessage = async (messageId: string, conversationId: string) => {
  const files = await prisma.messageAttachment.findMany({ where: { messageId }, select: { storageKey: true } });
  await prisma.$transaction([
    prisma.message.update({ where: { id: messageId }, data: { deletedAt: new Date(), body: '' } }),
    prisma.messageReaction.deleteMany({ where: { messageId } }),
    prisma.messageAttachment.deleteMany({ where: { messageId } }),
  ]);
  // The rows are gone first, so a failed disk delete never leaves a downloadable file behind.
  await Promise.all(files.map((f) => deleteFile(f.storageKey).catch((err) => console.error('Failed to delete chat file:', err))));
  await refreshLastMessage(conversationId);
};

// A single emoji (with skin tone / ZWJ sequences / variation selector), nothing else.
const EMOJI_PATTERN = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2})(?:️|⃣|[\u{1F3FB}-\u{1F3FF}]|‍(?:\p{Extended_Pictographic})️?)*$/u;
export const isSingleEmoji = (value: string) => value.length <= 16 && EMOJI_PATTERN.test(value);

export const toggleReaction = async (messageId: string, userId: string, emoji: string) => {
  const where = { messageId_userId_emoji: { messageId, userId, emoji } };
  const existing = await prisma.messageReaction.findUnique({ where, select: { id: true } });
  if (existing) await prisma.messageReaction.delete({ where: { id: existing.id } });
  else {
    const distinct = await prisma.messageReaction.findMany({ where: { messageId }, distinct: ['emoji'], select: { emoji: true } });
    if (distinct.length >= 20 && !distinct.some((d) => d.emoji === emoji)) throw new ChatError(400, 'This message has too many different reactions.');
    await prisma.messageReaction.create({ data: { messageId, userId, emoji } }).catch((error) => {
      if ((error as { code?: string }).code !== 'P2002') throw error; // double click: already there
    });
  }
  const rows = await prisma.messageReaction.findMany({ where: { messageId }, select: { emoji: true, userId: true }, orderBy: { createdAt: 'asc' } });
  return summarizeReactions(rows);
};

export const markRead = async (user: ChatUser, conversation: ConversationCore) => {
  const lastReadAt = new Date();
  await prisma.conversationMember.upsert({
    where: { conversationId_userId: { conversationId: conversation.id, userId: user.id } },
    create: { conversationId: conversation.id, userId: user.id, lastReadAt },
    update: { lastReadAt },
  });
  return lastReadAt;
};

// ─── Files ──────────────────────────────────────────────────────────────────

/** Uploaded but never sent (the tab closed) — cleaned up opportunistically after a day. */
export const cleanupAbandonedUploads = async (userId: string) => {
  const stale = await prisma.messageAttachment.findMany({
    where: { uploadedById: userId, messageId: null, createdAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
    select: { id: true, storageKey: true },
    take: 50,
  });
  if (!stale.length) return;
  await prisma.messageAttachment.deleteMany({ where: { id: { in: stale.map((s) => s.id) } } });
  await Promise.all(stale.map((s) => deleteFile(s.storageKey).catch(() => {})));
};

export const listFiles = async (conversationId: string) => {
  const rows = await prisma.messageAttachment.findMany({
    where: { conversationId, messageId: { not: null }, message: { deletedAt: null } },
    orderBy: { createdAt: 'desc' },
    take: 200,
    select: { ...attachmentSelect, messageId: true, message: { select: { author: { select: personSelect } } } },
  });
  return rows.map(({ message, ...file }) => ({ ...file, sharedBy: message ? toPerson(message.author) : null }));
};

// ─── Team changes → chat sidebars ───────────────────────────────────────────

export const teamMemberIds = async (teamId: string) =>
  ((await prisma.teamMembership.findMany({ where: { teamId }, select: { userId: true } })) ?? []).map((m) => m.userId);

/**
 * A team's channel follows the team: when people join, leave, or the team is renamed or
 * deleted, their chat lists refresh. Best effort — a failed push never fails the team change
 * (the next list load is correct anyway).
 */
export const notifyTeamChannelChanged = async (organizationId: string, teamId: string, alsoNotify: string[] = []) => {
  try {
    const ids = [...(await teamMemberIds(teamId)), ...alsoNotify];
    emitToUsers(organizationId, ids, 'conversation:changed', { teamId });
  } catch (error) {
    console.error('Team channel notification failed (non-fatal):', error);
  }
};

/**
 * The stored files of a team's channel. Deleting the team cascades their rows in the database,
 * but not the bytes in storage — read the keys first, then remove the files once the delete has
 * succeeded (removeStoredFiles), so a deleted team's content doesn't stay on disk.
 */
export const teamAttachmentKeys = async (organizationId: string, teamId: string) =>
  (
    await prisma.messageAttachment.findMany({
      where: { organizationId, conversation: { teamId } },
      select: { storageKey: true },
    })
  ).map((a) => a.storageKey);

export const removeStoredFiles = (keys: string[]) =>
  Promise.all(keys.map((key) => deleteFile(key).catch((err) => console.error('Failed to delete chat file:', err))));
