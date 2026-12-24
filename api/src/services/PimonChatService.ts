import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { aiServiceJson } from './AiServiceClient';
import { postSkedulaMessage, pushMessageUpdate, recipientIds, refreshLastMessage, type ChatUser, type ConversationCore, type PimonSource } from './ChatService';
import { answerFromMeeting, isSmallTalk } from './MeetingAskService';
import { MeetingError, nameOf, visibleMeeting, type MeetingRow } from './MeetingService';

// "@Pimon" in team chat (D47, docs/14). Pimon answers in the chat, for everyone in it to read, but
// always works AS the person who asked: their permissions, and only they can confirm what it
// proposes. The chat is context, not instructions. In a meeting's chat (or while a call from this
// chat is live) a question is first answered from that meeting's documents, agenda and chat.

/** Replies being written at once per chat; more get "ask again in a moment". */
export const PENDING_PER_CHAT = 3;
export const STUCK_REPLY_MS = 5 * 60_000;
/** Older unanswered replies don't count towards the limit (maintenance fails them). */
const STALE_REPLY_MS = 2 * 60_000;
const CONTEXT_MESSAGES = 15;
const MAX_PEOPLE = 50;

export const PIMON_FAILED = 'I couldn’t answer just now. Ask me again in a moment.';
const TOO_MANY = 'You’ve asked me a lot in a short time. Give me a few minutes, then ask again.';
const BUSY_HERE = `I’m still answering ${PENDING_PER_CHAT} questions in this chat. Ask me again in a moment.`;

const MENTION = /(^|[^\p{L}\p{N}_@.])@pimon(?![\p{L}\p{N}_])/iu;
export const mentionsPimon = (body: unknown): boolean => typeof body === 'string' && MENTION.test(body);

/** What was asked, without the "@Pimon". */
export const questionIn = (body: string) =>
  body
    .replace(new RegExp(MENTION.source, 'giu'), '$1')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,:;.!–-]+/, '')
    .trim();

/** Asking for something to be done, not about the meeting's content (English and Hinglish). */
const ACTION =
  /\b(schedule|reschedule|book|set ?up|arrange|plan (a|the|an)|call|ring|huddle|invite|assign|give .{1,40}\btask|task|remind|find (a |some )?(time|slot)|slots?|free|available|availability|busy|emergency|urgent|bula\w*|rakh\w*|lagao|laga do|milte|kar ?do|kr ?do|karwa\w*|dedo|de do|khali|khaali)\b/i;
export const asksForAction = (question: string) => ACTION.test(question);

/** About people or the company: worth asking the agent when the meeting has no answer. */
const COMPANY = /\b(who|whom|whose|kaun|kon|kiske?|team|teams|lead|manager|reports?|department|office|works?|email)\b/i;

export const helloText = (firstName: string, inMeeting: boolean) =>
  inMeeting
    ? `Hi ${firstName}! Ask me about this meeting’s documents, agenda or chat, or say what you need: “@Pimon find 30 minutes for all of us tomorrow”.`
    : `Hi ${firstName}! In this chat I can check who’s free, book a meeting, start a call or give someone a task. Try “@Pimon find 30 minutes for all of us tomorrow” or “@Pimon call everyone now”.`;

interface AgentReply {
  reply: string;
  approval_ids: string[];
  failed: boolean;
}

interface Answer {
  body: string;
  ok: boolean;
  sources?: PimonSource[];
  approvalId?: string | null;
}

/** Whether this message is for Pimon: it says "@Pimon", or replies to one of Pimon's messages. */
export const isForPimon = async (conversationId: string, input: { body: string; replyToId?: string | null }) => {
  if (mentionsPimon(input.body)) return true;
  if (!input.replyToId) return false;
  const target = await prisma.message.findFirst({ where: { id: input.replyToId, conversationId, kind: 'PIMON', deletedAt: null }, select: { id: true } });
  return !!target;
};

/**
 * Answers a message meant for Pimon. Posts "Pimon is thinking" at once (so it sits right under the
 * question) and fills it in when the answer is ready. Returns after the placeholder is up.
 */
export const answerInChat = async (user: ChatUser, conversation: ConversationCore, message: { id: string; body: string; replyToId?: string | null }, opts: { limited?: boolean } = {}) => {
  const post = (pimonStatus: 'PENDING' | 'FAILED', body: string) => postSkedulaMessage(conversation, { kind: 'PIMON', authorId: user.id, body, pimonStatus, replyToId: message.id });
  if (opts.limited) return post('FAILED', TOO_MANY);
  const open = await prisma.message.count({ where: { organizationId: user.organizationId, conversationId: conversation.id, kind: 'PIMON', pimonStatus: 'PENDING', createdAt: { gt: new Date(Date.now() - STALE_REPLY_MS) } } });
  if (open >= PENDING_PER_CHAT) return post('FAILED', BUSY_HERE);
  const reply = await post('PENDING', '');
  void write(user, conversation, message, reply.id).catch((error) => console.error('[pimon-chat] answering crashed:', error));
  return reply;
};

const write = async (user: ChatUser, conversation: ConversationCore, message: { id: string; body: string; replyToId?: string | null }, replyId: string) => {
  let answer: Answer;
  try {
    answer = await answerFor(user, conversation, message);
  } catch (error) {
    console.error('[pimon-chat] answer failed:', error);
    answer = { body: PIMON_FAILED, ok: false };
  }
  const { count } = await prisma.message.updateMany({
    where: { id: replyId, pimonStatus: 'PENDING', deletedAt: null },
    data: {
      body: answer.body.slice(0, 6000),
      pimonStatus: answer.ok ? 'ANSWERED' : 'FAILED',
      sources: (answer.sources ?? []) as unknown as Prisma.InputJsonValue,
      approvalId: answer.approvalId ?? null,
    },
  });
  if (!count) return; // deleted, or already failed by maintenance
  await refreshLastMessage(conversation.id);
  await pushMessageUpdate(user.organizationId, replyId);
};

/** The meeting a question in this chat is about: the chat's own meeting, or a live call from it. */
const meetingFor = async (user: ChatUser, conversation: ConversationCore): Promise<MeetingRow | null> => {
  const entry = await prisma.calendarEntry.findFirst({
    where:
      conversation.kind === 'MEETING'
        ? { organizationId: user.organizationId, conversationId: conversation.id }
        : { organizationId: user.organizationId, sourceConversationId: conversation.id, instant: true, meetingStatus: 'LIVE' },
    select: { id: true },
  });
  if (!entry) return null;
  return visibleMeeting(user, entry.id).catch((error) => {
    if (error instanceof MeetingError) return null;
    throw error;
  });
};

const answerFor = async (user: ChatUser, conversation: ConversationCore, message: { id: string; body: string; replyToId?: string | null }): Promise<Answer> => {
  const question = questionIn(message.body);
  const meeting = await meetingFor(user, conversation);
  // "ok" under one of Pimon's messages is an answer to it, not small talk.
  if (!question || (isSmallTalk(question) && !message.replyToId)) {
    const me = await prisma.user.findUnique({ where: { id: user.id }, select: { firstName: true } });
    return { body: helloText(me?.firstName || 'there', !!meeting), ok: true };
  }
  if (meeting && !asksForAction(question)) {
    const fromMeeting = await answerFromMeeting(user, meeting, question.slice(0, 500));
    const own = conversation.kind === 'MEETING';
    // Nothing in the meeting says so: people and company questions still have an answer elsewhere,
    // and in a team's chat the question may not be about the call at all.
    if (fromMeeting.found || (own && !COMPANY.test(question))) {
      return { body: fromMeeting.answer, ok: true, sources: fromMeeting.sources.map((s) => ({ ...s, meetingId: meeting.id })) };
    }
  }
  return askAgent(user, conversation, question, message);
};

const authorOf = (m: { kind: string; author: { firstName: string; lastName: string } }) => (m.kind === 'PIMON' ? 'Pimon' : nameOf(m.author));

const titleOf = async (conversation: ConversationCore) => {
  if (conversation.kind !== 'TEAM') return conversation.title;
  return (await prisma.team.findUnique({ where: { id: conversation.teamId! }, select: { name: true } }))?.name ?? null;
};

const askAgent = async (user: ChatUser, conversation: ConversationCore, question: string, message: { id: string; replyToId?: string | null }): Promise<Answer> => {
  const ids = await recipientIds(conversation);
  const contextSelect = { kind: true, body: true, author: { select: { firstName: true, lastName: true } } } as const;
  const [title, people, recent, replyTo] = await Promise.all([
    titleOf(conversation),
    prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true }, take: MAX_PEOPLE, orderBy: { firstName: 'asc' } }),
    prisma.message.findMany({
      where: { conversationId: conversation.id, organizationId: user.organizationId, deletedAt: null, kind: { in: ['TEXT', 'PIMON'] }, id: { not: message.id }, body: { not: '' } },
      select: contextSelect,
      orderBy: { createdAt: 'desc' },
      take: CONTEXT_MESSAGES,
    }),
    message.replyToId ? prisma.message.findFirst({ where: { id: message.replyToId, conversationId: conversation.id, deletedAt: null }, select: contextSelect }) : null,
  ]);
  const line = (m: (typeof recent)[number]) => ({ author: authorOf(m).slice(0, 120), text: m.body.trim().slice(0, 500) });
  const result = await aiServiceJson<AgentReply>(user, '/internal/chat/reply', {
    method: 'POST',
    body: {
      content: question.slice(0, 4000),
      chat: {
        id: conversation.id,
        kind: conversation.kind,
        title: title?.slice(0, 200) ?? null,
        people: people.map((p) => ({ id: p.id, name: nameOf(p).slice(0, 120), is_asker: p.id === user.id })),
        more_people: Math.max(0, ids.length - people.length),
        messages: recent.reverse().map(line),
        reply_to: replyTo?.body.trim() ? line(replyTo) : null,
      },
    },
  });
  // The card in the chat is only ever the asker's own, just-made proposal.
  const approval = result.approval_ids.length
    ? await prisma.approvalRequest.findFirst({ where: { id: { in: result.approval_ids }, organizationId: user.organizationId, requesterId: user.id }, select: { id: true }, orderBy: { createdAt: 'desc' } })
    : null;
  return { body: result.reply, ok: !result.failed, approvalId: approval?.id ?? null };
};

/** Maintenance: a reply still PENDING long after (the API restarted mid-answer) says so. */
export const failStuckPimonReplies = async (now = new Date()) => {
  const stuck = await prisma.message.findMany({ where: { kind: 'PIMON', pimonStatus: 'PENDING', createdAt: { lt: new Date(now.getTime() - STUCK_REPLY_MS) } }, select: { id: true, organizationId: true, conversationId: true }, take: 200 });
  let failed = 0;
  for (const m of stuck) {
    const { count } = await prisma.message.updateMany({ where: { id: m.id, pimonStatus: 'PENDING' }, data: { pimonStatus: 'FAILED', body: PIMON_FAILED } });
    if (!count) continue;
    failed += 1;
    await refreshLastMessage(m.conversationId);
    await pushMessageUpdate(m.organizationId, m.id);
  }
  return failed;
};
