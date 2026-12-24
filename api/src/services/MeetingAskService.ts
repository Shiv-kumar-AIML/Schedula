import { Prisma, type MeetingAsk } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { emitToUsers } from '../realtime/socket';
import { aiServiceJson, type Actor } from './AiServiceClient';
import { MeetingError, chatOf, nameOf, peopleOf, visibleMeeting, type MeetingActor, type MeetingRow } from './MeetingService';

// Asking Pimon in a meeting (D44, docs/08). The API decides what Pimon may read: it searches only
// THIS meeting's documents (the search query is scoped — nothing else can be retrieved), adds the
// meeting's details and recent chat, and sends those numbered sources to ai-service, which
// answers only from them and cites [n]. A private question is seen by the asker only; a shared one
// by everyone in the meeting (organiser + attendees). Guests never see Pimon (v1).

/** Questions answered at once per meeting; more get "ask again in a moment". */
export const ASKS_PER_MEETING = 3;
/** A question still PENDING after this long no longer blocks new ones (the job fails it later). */
export const ASK_STALE_MS = 2 * 60_000;
/** Maintenance marks a question FAILED after this long. */
export const STUCK_ASK_MS = 5 * 60_000;
/** The same shared question within this window gets the earlier answer, not a new one. */
export const DUPLICATE_MS = 30_000;
export const TOP_PASSAGES = 6;
const CANDIDATES = 12;
const CHAT_MESSAGES = 20;
const RRF_K = 60;
export const ASK_FAILED_TEXT = 'Pimon couldn’t answer just now. Try again in a moment.';

type AskRow = MeetingAsk & { asker: { user: { firstName: string; lastName: string } } };

export interface AskSource {
  n: number;
  kind: 'meeting' | 'chat' | 'document';
  documentId?: string;
  fileName?: string;
  page?: number | null;
  quote: string;
}

const askInclude = { asker: { select: { user: { select: { firstName: true, lastName: true } } } } } as const;

export const toAsk = (a: AskRow) => ({
  id: a.id,
  meetingId: a.entryId,
  question: a.question,
  shared: a.shared,
  status: a.status,
  answer: a.answer,
  sources: a.sources as unknown as AskSource[],
  asker: { userId: a.askerId, name: nameOf(a.asker.user) },
  createdAt: a.createdAt,
  answeredAt: a.answeredAt,
});

/** Who sees a question: everyone in the meeting if shared, else only the asker. */
const audience = (m: Pick<MeetingRow, 'createdById' | 'attendees'>, a: Pick<MeetingAsk, 'shared' | 'askerId'>) => (a.shared ? peopleOf(m as MeetingRow) : [a.askerId]);

const pushAsk = (m: MeetingRow, a: AskRow) => emitToUsers(m.organizationId, audience(m, a), 'meeting:ask', { meetingId: m.id, ask: toAsk(a) });

/** Shared questions plus my own private ones, oldest first (the latest 50). */
export const listAsks = async (actor: MeetingActor, meetingId: string) => {
  const m = await visibleMeeting(actor, meetingId);
  const rows = await prisma.meetingAsk.findMany({
    where: { organizationId: actor.organizationId, entryId: m.id, OR: [{ shared: true }, { askerId: actor.id }] },
    include: askInclude,
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return rows.reverse().map(toAsk);
};

export const askPimon = async (actor: MeetingActor, meetingId: string, input: { question: string; shared: boolean }, now = new Date()) => {
  const m = await visibleMeeting(actor, meetingId);
  const live = new Date(now.getTime() - ASK_STALE_MS);
  const base = { organizationId: actor.organizationId, entryId: m.id };

  const mine = await prisma.meetingAsk.count({ where: { ...base, askerId: actor.id, status: 'PENDING', createdAt: { gt: live } } });
  if (mine > 0) throw new MeetingError(409, 'Pimon is still answering your last question.', 'BUSY');

  if (input.shared) {
    const same = await prisma.meetingAsk.findFirst({
      where: { ...base, shared: true, status: { not: 'FAILED' }, question: { equals: input.question, mode: 'insensitive' }, createdAt: { gt: new Date(now.getTime() - DUPLICATE_MS) } },
      include: askInclude,
      orderBy: { createdAt: 'desc' },
    });
    if (same) return { ask: toAsk(same), duplicate: true };
  }

  const open = await prisma.meetingAsk.count({ where: { ...base, status: 'PENDING', createdAt: { gt: live } } });
  if (open >= ASKS_PER_MEETING) throw new MeetingError(429, `Pimon is answering ${ASKS_PER_MEETING} questions in this meeting. Ask again in a moment.`, 'FULL');

  const row = await prisma.meetingAsk.create({ data: { ...base, askerId: actor.id, question: input.question, shared: input.shared }, include: askInclude });
  pushAsk(m, row);
  void answerAsk(actor, row.id).catch((error) => console.error('[meeting-asks] answering crashed:', error));
  return { ask: toAsk(row), duplicate: false };
};

// ─── Search ─────────────────────────────────────────────────────────────────

/** Search words → a tsquery of ORed lexemes. Only letters and digits survive, so it can't be malformed. */
export const toTsQuery = (terms: string[]) => {
  const words = [...new Set(terms.flatMap((t) => t.toLowerCase().split(/[^\p{L}\p{N}]+/u)).filter((w) => w.length > 0 && w.length <= 40))].slice(0, 24);
  return words.join(' | ');
};

const cosine = (a: number[], b: number[]) => {
  if (a.length !== b.length || !a.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
};

/** Reciprocal rank fusion: each list votes 1/(60+rank); the best ids overall, in order. */
export const fuse = (lists: string[][], take = TOP_PASSAGES) => {
  const score = new Map<string, number>();
  for (const list of lists) list.forEach((id, rank) => score.set(id, (score.get(id) ?? 0) + 1 / (RRF_K + rank + 1)));
  return [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, take).map(([id]) => id);
};

export interface Passage {
  id: string;
  documentId: string;
  fileName: string;
  page: number | null;
  text: string;
}

/**
 * The passages most likely to answer, from THIS meeting's READY documents only: keyword search
 * (PostgreSQL full-text) and, when vectors exist for the same model, vector similarity — merged.
 * A meeting with only a few passages gets all of them (nothing to rank).
 */
export const searchPassages = async (organizationId: string, entryId: string, query: { terms: string[]; embedding: number[] | null; embeddingModel: string | null }): Promise<Passage[]> => {
  const inMeeting = { organizationId, document: { organizationId, entryId, status: 'READY' as const } };
  const total = await prisma.meetingDocumentChunk.count({ where: inMeeting });
  if (!total) return [];

  let ids: string[];
  if (total <= TOP_PASSAGES) {
    ids = (await prisma.meetingDocumentChunk.findMany({ where: inMeeting, select: { id: true }, orderBy: [{ documentId: 'asc' }, { ordinal: 'asc' }] })).map((c) => c.id);
  } else {
    const tsq = toTsQuery(query.terms);
    const keyword = tsq
      ? (
          await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
            SELECT c."id"
            FROM "MeetingDocumentChunk" c
            JOIN "MeetingDocument" d ON d."id" = c."documentId" AND d."organizationId" = c."organizationId"
            CROSS JOIN to_tsquery('english', ${tsq}) q
            WHERE c."organizationId" = ${organizationId} AND d."entryId" = ${entryId} AND d."status" = 'READY'
              AND to_tsvector('english', c."text") @@ q
            ORDER BY ts_rank_cd(to_tsvector('english', c."text"), q) DESC, c."ordinal" ASC
            LIMIT ${CANDIDATES}`)
        ).map((r) => r.id)
      : [];
    let vector: string[] = [];
    if (query.embedding?.length && query.embeddingModel) {
      const rows = await prisma.meetingDocumentChunk.findMany({
        where: { organizationId, document: { ...inMeeting.document, embeddingModel: query.embeddingModel } },
        select: { id: true, embedding: true },
      });
      vector = rows
        .map((r) => ({ id: r.id, score: cosine(query.embedding!, r.embedding) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, CANDIDATES)
        .map((r) => r.id);
    }
    ids = fuse([keyword, vector]);
  }
  if (!ids.length) return [];
  const rows = await prisma.meetingDocumentChunk.findMany({
    where: { id: { in: ids }, organizationId },
    select: { id: true, documentId: true, page: true, text: true, document: { select: { fileName: true } } },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => {
    const r = byId.get(id);
    return r ? [{ id: r.id, documentId: r.documentId, fileName: r.document.fileName, page: r.page, text: r.text }] : [];
  });
};

// ─── Answering ──────────────────────────────────────────────────────────────

const when = (d: Date, timeZone: string) => {
  try {
    return new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeStyle: 'short', timeZone }).format(d);
  } catch {
    return d.toISOString();
  }
};

/** Source [1]: what the meeting is — written in code from the meeting row. */
export const meetingFacts = (m: MeetingRow, timeZone: string) =>
  [
    `Title: ${m.title}`,
    m.allDay ? `Date: ${m.startDate ?? when(m.startAt, timeZone)} (all day)` : `Time: ${when(m.startAt, timeZone)} – ${when(m.endAt, timeZone)} (${timeZone})`,
    `Status: ${m.meetingStatus === 'LIVE' ? 'in progress' : m.meetingStatus === 'ENDED' ? 'ended' : 'scheduled'}`,
    m.location ? `Place: ${m.location}` : null,
    `Organiser: ${nameOf(m.createdBy)}`,
    `Invited: ${m.attendees.map((a) => `${nameOf(a.user)} (${a.response === 'ACCEPTED' ? 'going' : a.response === 'DECLINED' ? 'not going' : 'no reply yet'})`).join(', ') || 'nobody else'}`,
    m.guests.length ? `Guests from outside the company: ${m.guests.map((g) => g.name).join(', ')}` : null,
    m.agenda ? `Agenda:\n${m.agenda}` : 'Agenda: none written',
    m.notes ? `Notes:\n${m.notes}` : null,
  ]
    .filter(Boolean)
    .join('\n');

/** The latest messages of the chat this person sees with the meeting. Pimon's own replies are
 *  left out: they'd be quoted back as if they were a source. */
const recentChat = async (actor: MeetingActor, m: MeetingRow) => {
  const conversationId = await chatOf(actor, m);
  if (!conversationId) return null;
  const messages = await prisma.message.findMany({
    where: { conversationId, organizationId: m.organizationId, deletedAt: null, kind: 'TEXT' },
    select: { body: true, author: { select: { firstName: true, lastName: true } } },
    orderBy: { createdAt: 'desc' },
    take: CHAT_MESSAGES,
  });
  const lines = messages
    .reverse()
    .filter((x) => x.body.trim())
    .map((x) => `${nameOf(x.author)}: ${x.body.trim().slice(0, 500)}`);
  return lines.length ? lines.join('\n').slice(-6000) : null;
};

interface QueryReply {
  terms: string[];
  embedding: number[] | null;
  embeddingModel: string | null;
}
interface AnswerReply {
  answer: string;
  cited: number[];
  found: boolean;
  model: string | null;
}

/** The numbered sources for one question: meeting facts, recent chat, then document passages. */
export const buildSources = (facts: string, chat: string | null, passages: Passage[]) => {
  const sources: { n: number; label: string; text: string; ref: Omit<AskSource, 'n' | 'quote'> }[] = [{ n: 1, label: 'Meeting details', text: facts.slice(0, 8000), ref: { kind: 'meeting' } }];
  if (chat) sources.push({ n: sources.length + 1, label: 'Meeting chat (latest messages)', text: chat, ref: { kind: 'chat' } });
  for (const p of passages) {
    sources.push({
      n: sources.length + 1,
      label: `${p.fileName}${p.page ? `, page ${p.page}` : ''}`.slice(0, 300),
      text: p.text.slice(0, 8000),
      ref: { kind: 'document', documentId: p.documentId, fileName: p.fileName, page: p.page },
    });
  }
  return sources;
};

const clip = (text: string) => (text.length > 280 ? `${text.slice(0, 277).trimEnd()}…` : text);
const wordsOf = (text: string) => new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3 || /^\d+$/.test(w)));

/** The sentence of a source that shares most words with the question and answer — what to show as the quote. */
export const quoteOf = (text: string, about: string) => {
  const want = wordsOf(about);
  const sentences = text.split(/(?<=[.!?।])\s+|\n+/).map((x) => x.trim()).filter(Boolean);
  let best = sentences[0] ?? text;
  let bestScore = -1;
  for (const sentence of sentences) {
    let score = 0;
    for (const w of wordsOf(sentence)) if (want.has(w)) score += 1;
    if (score > bestScore) [best, bestScore] = [sentence, score];
  }
  return clip(best);
};

// Greetings and small talk ("hi", "hhhhhi", "thanks", "namaste") aren't questions about the
// meeting: searching for them only produces "the documents don't say". They get a reply written in
// code — no search, no LLM call.
const SMALL_TALK = new Set([
  'hi', 'hii', 'hey', 'hello', 'helo', 'hlo', 'yo', 'sup', 'hai', 'namaste', 'namaskar', 'salaam', 'good morning', 'good afternoon',
  'good evening', 'morning', 'thanks', 'thank you', 'thankyou', 'thx', 'ty', 'shukriya', 'dhanyavad', 'ok', 'okay', 'k', 'cool', 'nice',
  'great', 'hm', 'bye', 'test', 'testing', 'kaise ho', 'kya haal hai', 'how are you', 'whats up', 'pimon', 'hi pimon', 'hello pimon', 'hey pimon',
]);

/** Lower-case, no punctuation, repeated letters squeezed ("hhhhhhhi!!" → "hi", "heyyy" → "hey"). */
export const normalizeSmallTalk = (question: string) =>
  question
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/(\p{L})\1+/gu, '$1')
    .replace(/\s+/g, ' ')
    .trim();

export const isSmallTalk = (question: string) => {
  const q = normalizeSmallTalk(question);
  return !q || SMALL_TALK.has(q) || SMALL_TALK.has(q.replace(/^(hi|hey|hello) /, ''));
};

export const smallTalkReply = (readyDocuments: number) =>
  readyDocuments > 0
    ? `Hi! I’m Pimon. Ask me anything about this meeting — its ${readyDocuments === 1 ? 'document' : `${readyDocuments} documents`}, the agenda, who’s invited or what was said in the chat — and I’ll show where I found each answer.`
    : 'Hi! I’m Pimon. Ask me about this meeting — the agenda, who’s invited, or what was said in the chat. No documents are attached yet: add the plan, spec or slides from the Documents tab (📄) and I can answer from them too, with the page.';

export interface MeetingAnswer {
  answer: string;
  sources: AskSource[];
  model: string | null;
  /** False = nothing in the meeting answers it. */
  found: boolean;
}

/**
 * One question about one meeting, answered from what the API chose for it: the meeting's details,
 * recent chat and the best passages of its documents. The meeting must have been read as `actor`.
 */
export const answerFromMeeting = async (actor: Actor, m: MeetingRow, question: string): Promise<MeetingAnswer> => {
  const [org, user] = await Promise.all([
    prisma.organization.findUnique({ where: { id: actor.organizationId }, select: { name: true, timezone: true } }),
    prisma.user.findUnique({ where: { id: actor.id }, select: { timezone: true } }),
  ]);
  const timeZone = user?.timezone || org?.timezone || 'UTC';
  const readyDocuments = await prisma.meetingDocument.count({ where: { organizationId: actor.organizationId, entryId: m.id, status: 'READY' } });
  if (isSmallTalk(question)) return { answer: smallTalkReply(readyDocuments), sources: [], model: null, found: true };
  let query: QueryReply;
  try {
    query = await aiServiceJson<QueryReply>(actor, '/internal/meetings/query', { method: 'POST', body: { question } });
  } catch {
    query = { terms: question.split(/\s+/), embedding: null, embeddingModel: null };
  }
  const passages = await searchPassages(actor.organizationId, m.id, query);
  const sources = buildSources(meetingFacts(m, timeZone), await recentChat(actor, m), passages);
  const reply = await aiServiceJson<AnswerReply>(actor, '/internal/meetings/answer', {
    method: 'POST',
    body: { question, company: org?.name ?? '', sources: sources.map(({ n, label, text }) => ({ n, label, text })) },
  });
  const cited = sources.filter((s) => reply.cited.includes(s.n)).map((s) => ({ n: s.n, ...s.ref, quote: quoteOf(s.text, `${question} ${reply.answer}`) }));
  const answer = !reply.found && readyDocuments === 0 ? reply.answer + NO_DOCUMENTS_HINT : reply.answer;
  return { answer: answer.slice(0, 4000), sources: cited, model: reply.model, found: reply.found };
};

export const NO_DOCUMENTS_HINT = ' No documents are attached to this meeting yet — add one from the Documents tab (📄) and ask again.';

/**
 * Runs one question to its answer (in the background after POST /ask). Uses the ASKER's identity
 * for ai-service and re-reads the meeting as them — taken off the meeting meanwhile → it fails.
 */
export const answerAsk = async (actor: Actor, askId: string) => {
  const ask = await prisma.meetingAsk.findFirst({ where: { id: askId, organizationId: actor.organizationId, askerId: actor.id, status: 'PENDING' } });
  if (!ask) return;
  let m: MeetingRow | null = null;
  let result: { answer: string; sources: AskSource[]; model: string | null; ok: boolean };
  try {
    m = await visibleMeeting(actor, ask.entryId);
    const { found: _found, ...answered } = await answerFromMeeting(actor, m, ask.question);
    result = { ...answered, ok: true };
  } catch (error) {
    if (!(error instanceof MeetingError)) console.error('[meeting-asks] answer failed:', error);
    result = { answer: ASK_FAILED_TEXT, sources: [], model: null, ok: false };
  }
  return finish(ask.id, result, m, actor);
};

/** Saves the outcome (only if still PENDING) and pushes it to whoever may see it. */
const finish = async (askId: string, result: { answer: string; sources: AskSource[]; model: string | null; ok: boolean }, m: MeetingRow | null, actor: Actor) => {
  await prisma.meetingAsk.updateMany({
    where: { id: askId, status: 'PENDING' },
    data: { status: result.ok ? 'ANSWERED' : 'FAILED', answer: result.answer, sources: result.sources as unknown as Prisma.InputJsonValue, model: result.model, answeredAt: new Date() },
  });
  const row = await prisma.meetingAsk.findUnique({ where: { id: askId }, include: askInclude });
  if (!row) return;
  // Taken off the meeting meanwhile: tell only the asker (their own question failed).
  if (m) pushAsk(m, row);
  else emitToUsers(actor.organizationId, [actor.id], 'meeting:ask', { meetingId: row.entryId, ask: toAsk(row) });
};

/** Maintenance: a question stuck in PENDING (the API restarted mid-answer) is marked FAILED. */
export const failStuckAsks = async (now = new Date()) =>
  (
    await prisma.meetingAsk.updateMany({
      where: { status: 'PENDING', createdAt: { lt: new Date(now.getTime() - STUCK_ASK_MS) } },
      data: { status: 'FAILED', answer: ASK_FAILED_TEXT, answeredAt: now },
    })
  ).count;
