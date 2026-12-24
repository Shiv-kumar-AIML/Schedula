import type { MeetingDocument } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { emitToUsers } from '../realtime/socket';
import { detectFileType } from '../utils/fileType';
import { AiServiceError, aiServiceBytes, type Actor } from './AiServiceClient';
import { MeetingError, nameOf, peopleOf, visibleMeeting, type MeetingActor, type MeetingRow } from './MeetingService';
import { deleteFile, newStorageKey, openFile, putFile } from './StorageService';

// A meeting's documents (D44, docs/08): files the organiser and attendees attach so Pimon can
// answer from them in the meeting. Guests never see them. The file is kept by StorageService;
// ai-service reads it into page-tagged passages, which are stored here for search.

export const DOC_MAX_BYTES = 20 * 1024 * 1024;
export const DOC_LIMIT = 20;
/** A document still PROCESSING after this long is marked FAILED (maintenance job). */
export const STUCK_DOCUMENT_MS = 10 * 60_000;

export type ReadableKind = 'pdf' | 'docx' | 'pptx' | 'text';

/** What ai-service can read, from the type detected in the file's bytes (never its name). */
export const readableKind = (buffer: Buffer, fileName: string): { kind: ReadableKind; mime: string } | null => {
  const type = detectFileType(buffer, fileName);
  if (!type) return null;
  if (type.kind === 'pdf') return { kind: 'pdf', mime: type.mime };
  if (type.kind === 'text' && type.mime !== 'application/json') return { kind: 'text', mime: type.mime };
  if (type.mime.endsWith('wordprocessingml.document')) return { kind: 'docx', mime: type.mime };
  if (type.mime.endsWith('presentationml.presentation')) return { kind: 'pptx', mime: type.mime };
  return null;
};

const kindOfMime = (mime: string): ReadableKind =>
  mime === 'application/pdf' ? 'pdf' : mime.endsWith('wordprocessingml.document') ? 'docx' : mime.endsWith('presentationml.presentation') ? 'pptx' : 'text';

const documentSelect = {
  id: true,
  entryId: true,
  fileName: true,
  mimeType: true,
  sizeBytes: true,
  status: true,
  failureReason: true,
  pageCount: true,
  chunkCount: true,
  uploadedById: true,
  createdAt: true,
  uploadedBy: { select: { user: { select: { firstName: true, lastName: true } } } },
} as const;

type DocumentRow = Pick<MeetingDocument, 'id' | 'entryId' | 'fileName' | 'mimeType' | 'sizeBytes' | 'status' | 'failureReason' | 'pageCount' | 'chunkCount' | 'uploadedById' | 'createdAt'> & {
  uploadedBy: { user: { firstName: string; lastName: string } };
};

export const toDocument = (d: DocumentRow, viewerId: string, organizerId: string) => ({
  id: d.id,
  fileName: d.fileName,
  mimeType: d.mimeType,
  sizeBytes: d.sizeBytes,
  status: d.status,
  failureReason: d.failureReason,
  pageCount: d.pageCount,
  chunkCount: d.chunkCount,
  uploadedBy: { userId: d.uploadedById, name: nameOf(d.uploadedBy.user) },
  createdAt: d.createdAt,
  // The person who added it, or the organiser.
  canRemove: d.uploadedById === viewerId || organizerId === viewerId,
});

const documentsChanged = (m: MeetingRow) => emitToUsers(m.organizationId, peopleOf(m), 'meeting:changed', { id: m.id, documents: true });

export const listDocuments = async (actor: MeetingActor, meetingId: string) => {
  const m = await visibleMeeting(actor, meetingId);
  const rows = await prisma.meetingDocument.findMany({ where: { organizationId: actor.organizationId, entryId: m.id }, select: documentSelect, orderBy: { createdAt: 'asc' } });
  return rows.map((d) => toDocument(d, actor.id, m.createdById));
};

export const addDocument = async (actor: MeetingActor, meetingId: string, file: { buffer: Buffer; fileName: string }) => {
  const m = await visibleMeeting(actor, meetingId);
  if (m.meetingStatus === 'ENDED') throw new MeetingError(409, 'This meeting has ended. Documents can’t be added any more.', 'ENDED');
  const readable = readableKind(file.buffer, file.fileName);
  if (!readable) throw new MeetingError(415, 'Pimon reads PDF, Word (.docx), PowerPoint (.pptx) and text files (.txt, .md, .csv).', 'UNSUPPORTED');
  const count = await prisma.meetingDocument.count({ where: { organizationId: actor.organizationId, entryId: m.id } });
  if (count >= DOC_LIMIT) throw new MeetingError(400, `A meeting can have up to ${DOC_LIMIT} documents. Remove one first.`, 'TOO_MANY');

  const storageKey = newStorageKey(actor.organizationId);
  await putFile(storageKey, file.buffer);
  let row: DocumentRow;
  try {
    row = await prisma.meetingDocument.create({
      data: { organizationId: actor.organizationId, entryId: m.id, uploadedById: actor.id, fileName: file.fileName, mimeType: readable.mime, sizeBytes: file.buffer.length, storageKey },
      select: documentSelect,
    });
  } catch (error) {
    // No row → no way to reach the file, so don't leave it on disk.
    await deleteFile(storageKey).catch(() => {});
    throw error;
  }
  documentsChanged(m);
  void indexDocument(actor, row.id).catch((error) => console.error('[meeting-documents] indexing crashed:', error));
  return toDocument(row, actor.id, m.createdById);
};

const readAll = (key: string) =>
  new Promise<Buffer>((resolve, reject) => {
    const parts: Buffer[] = [];
    openFile(key)
      .on('data', (chunk) => parts.push(chunk as Buffer))
      .on('end', () => resolve(Buffer.concat(parts)))
      .on('error', reject);
  });

interface ReadReply {
  pages: number | null;
  passages: { ordinal: number; page: number | null; text: string; embedding: number[] | null }[];
  embeddingModel: string | null;
}

const failureText = (error: unknown) => {
  if (error instanceof AiServiceError && (error.status === 422 || error.status === 413)) {
    const message = (error.detail as { message?: { message?: unknown } } | null)?.message?.message;
    if (typeof message === 'string' && message.length <= 300) return message;
    return 'Pimon couldn’t read this file.';
  }
  return 'Pimon couldn’t read this file just now. Remove it and add it again.';
};

/**
 * ai-service reads the file into passages; they are saved here and the document becomes READY.
 * Safe to run twice: the passages are replaced, and only a document still PROCESSING changes.
 * The uploader is the acting identity for ai-service.
 */
export const indexDocument = async (actor: Actor, documentId: string) => {
  const doc = await prisma.meetingDocument.findFirst({ where: { id: documentId, organizationId: actor.organizationId, status: 'PROCESSING' } });
  if (!doc) return;
  let outcome: { ok: true; reply: ReadReply } | { ok: false; reason: string };
  try {
    const bytes = await readAll(doc.storageKey);
    const reply = await aiServiceBytes<ReadReply>(actor, `/internal/documents/read?kind=${encodeURIComponent(kindOfMime(doc.mimeType))}`, bytes);
    outcome = { ok: true, reply };
  } catch (error) {
    if (!(error instanceof AiServiceError)) console.error('[meeting-documents] read failed:', error);
    outcome = { ok: false, reason: failureText(error) };
  }

  try {
    if (outcome.ok) {
      const { reply } = outcome;
      const passages = reply.passages.filter((p) => p.text.trim()).slice(0, 400);
      await prisma.$transaction([
        prisma.meetingDocumentChunk.deleteMany({ where: { documentId: doc.id } }),
        prisma.meetingDocumentChunk.createMany({
          data: passages.map((p, i) => ({ organizationId: doc.organizationId, documentId: doc.id, ordinal: i, page: p.page, text: p.text.slice(0, 6000), embedding: p.embedding ?? [] })),
        }),
        prisma.meetingDocument.updateMany({
          where: { id: doc.id, status: 'PROCESSING' },
          data: { status: 'READY', pageCount: reply.pages, chunkCount: passages.length, embeddingModel: passages.some((p) => p.embedding?.length) ? reply.embeddingModel : null },
        }),
      ]);
    } else {
      await prisma.meetingDocument.updateMany({ where: { id: doc.id, status: 'PROCESSING' }, data: { status: 'FAILED', failureReason: outcome.reason } });
    }
  } catch (error) {
    // Removed while it was being read: nothing left to update.
    if (!(await prisma.meetingDocument.findUnique({ where: { id: doc.id }, select: { id: true } }))) return;
    throw error;
  }
  const m = await prisma.calendarEntry.findFirst({ where: { id: doc.entryId, organizationId: doc.organizationId }, select: { id: true, organizationId: true, createdById: true, attendees: { select: { user: { select: { id: true } } } } } });
  if (m) emitToUsers(m.organizationId, [m.createdById, ...m.attendees.map((a) => a.user.id)], 'meeting:changed', { id: m.id, documents: true });
};

const documentIn = async (actor: MeetingActor, meetingId: string, documentId: string) => {
  const m = await visibleMeeting(actor, meetingId);
  const doc = await prisma.meetingDocument.findFirst({ where: { id: documentId, entryId: m.id, organizationId: actor.organizationId } });
  if (!doc) throw new MeetingError(404, 'Document not found');
  return { m, doc };
};

/** The file, for the download route (access re-checked on every request). */
export const documentFile = async (actor: MeetingActor, meetingId: string, documentId: string) => (await documentIn(actor, meetingId, documentId)).doc;

export const removeDocument = async (actor: MeetingActor, meetingId: string, documentId: string) => {
  const { m, doc } = await documentIn(actor, meetingId, documentId);
  if (doc.uploadedById !== actor.id && m.createdById !== actor.id) throw new MeetingError(403, 'Only the person who added it, or the organiser, can remove it.', 'NOT_YOURS');
  // Row first (its passages go with it), then the file: Pimon stops using it at once.
  await prisma.meetingDocument.delete({ where: { id: doc.id } });
  await deleteFile(doc.storageKey).catch((error) => console.error('[meeting-documents] file delete failed:', error));
  documentsChanged(m);
  return { fileName: doc.fileName };
};

/**
 * A meeting deleted, or changed into something that isn't a meeting: its documents go too
 * (rows and files). Call BEFORE deleting the entry — the rows cascade, the files don't.
 */
export const dropMeetingDocuments = async (organizationId: string, entryId: string) => {
  const docs = await prisma.meetingDocument.findMany({ where: { organizationId, entryId }, select: { id: true, storageKey: true } });
  if (!docs.length) return 0;
  await prisma.meetingDocument.deleteMany({ where: { organizationId, id: { in: docs.map((d) => d.id) } } });
  await Promise.all(docs.map((d) => deleteFile(d.storageKey).catch(() => {})));
  return docs.length;
};

/** Maintenance: a document stuck in PROCESSING (the API restarted mid-read) is marked FAILED. */
export const failStuckDocuments = async (now = new Date()) =>
  (
    await prisma.meetingDocument.updateMany({
      where: { status: 'PROCESSING', createdAt: { lt: new Date(now.getTime() - STUCK_DOCUMENT_MS) } },
      data: { status: 'FAILED', failureReason: 'Reading this file didn’t finish. Remove it and add it again.' },
    })
  ).count;
