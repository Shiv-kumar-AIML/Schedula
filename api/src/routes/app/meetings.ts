import express from 'express';
import multer from 'multer';
import { z } from 'zod';
import { calendarLimiter, callLimiter, chatUploadLimiter, pimonChatLimiter } from '../../middleware/rateLimiters';
import { recordAuditEvent } from '../../services/AuditEventService';
import { ringAgain } from '../../services/CallService';
import { askPimon, listAsks } from '../../services/MeetingAskService';
import { DOC_MAX_BYTES, addDocument, documentFile, listDocuments, removeDocument } from '../../services/MeetingDocumentService';
import { openFile } from '../../services/StorageService';
import { MeetingError, addGuest, endMeeting, joinMeeting, listMeetings, meetingDetail, removeGuest, respond, setAgenda } from '../../services/MeetingService';

// Meetings (docs/07, D42). Mounted behind authenticateUser. A meeting is created, changed and
// removed through /calendar/entries (kind MEETING); here are its list, page, RSVP, agenda and
// video room. Only the organiser and the attendees see one — anyone else gets 404.

const router = express.Router();

const idParams = z.object({ id: z.string().uuid('Invalid meeting ID format') });
const listQuery = z.object({ when: z.enum(['upcoming', 'past']).default('upcoming') }).strict();
const guestParams = z.object({ id: z.string().uuid('Invalid meeting ID format'), guestId: z.string().uuid('Invalid guest ID format') });
const guestSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter the guest’s name').max(80, 'Keep the name under 80 characters'),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .max(254)
      .email('Enter a valid email')
      .nullish()
      .or(z.literal('').transform(() => null))
      .transform((v) => v ?? null),
  })
  .strict();
const documentParams = z.object({ id: z.string().uuid('Invalid meeting ID format'), documentId: z.string().uuid('Invalid document ID format') });
const askSchema = z
  .object({
    question: z.string().trim().min(1, 'Ask Pimon something').max(500, 'Keep the question under 500 characters'),
    shared: z.boolean().default(false),
  })
  .strict();
const rsvpSchema = z.object({ response: z.enum(['ACCEPTED', 'DECLINED']) }).strict();
const agendaSchema = z
  .object({
    agenda: z
      .string()
      .trim()
      .max(4000, 'Keep the agenda under 4000 characters')
      .nullable()
      .transform((v) => v || null),
  })
  .strict();

const badRequest = (res: express.Response, error: z.ZodError) => res.status(400).json({ message: error.issues[0]?.message ?? 'Validation Error', errors: error.issues });

const fail = (res: express.Response, error: unknown, where: string, message: string) => {
  if (error instanceof MeetingError) return res.status(error.status).json({ message: error.message, code: error.code });
  console.error(`Error in ${where}:`, error);
  return res.status(500).json({ message });
};

/**
 * @swagger
 * /api/app/meetings:
 *   get:
 *     summary: Your meetings — upcoming (soonest first, live ones included) or past (latest first)
 *     tags: [Meetings]
 *     parameters:
 *       - { in: query, name: when, schema: { type: string, enum: [upcoming, past], default: upcoming } }
 *     responses:
 *       200: { description: "{ meetings: [{ id, title, start, end, status, organizer, myResponse, going, attendeeCount, canJoin, joinOpensAt }] }" }
 */
router.get('/', async (req, res) => {
  const parsed = listQuery.safeParse(req.query);
  if (!parsed.success) return badRequest(res, parsed.error);
  try {
    return res.json({ meetings: await listMeetings(req.user!, parsed.data.when) });
  } catch (error) {
    return fail(res, error, 'GET /api/app/meetings', 'Failed to load meetings');
  }
});

/**
 * @swagger
 * /api/app/meetings/{id}:
 *   get:
 *     summary: One meeting — time, organiser, attendees with their RSVP, agenda, notes, its chat, and whether the room is open
 *     tags: [Meetings]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: "{ meeting }" }
 *       404: { description: Not found, or you're not in it }
 */
router.get('/:id', async (req, res) => {
  const params = idParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  try {
    return res.json({ meeting: await meetingDetail(req.user!, params.data.id) });
  } catch (error) {
    return fail(res, error, 'GET /api/app/meetings/:id', 'Failed to load the meeting');
  }
});

/**
 * @swagger
 * /api/app/meetings/{id}/rsvp:
 *   post:
 *     summary: Answer an invitation ({ response ACCEPTED | DECLINED }). The organiser is told.
 *     tags: [Meetings]
 *     responses:
 *       200: { description: "{ meeting }" }
 *       400: { description: The organiser doesn't RSVP }
 */
router.post('/:id/rsvp', async (req, res) => {
  const params = idParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  const parsed = rsvpSchema.safeParse(req.body ?? {});
  if (!parsed.success) return badRequest(res, parsed.error);
  try {
    const meeting = await respond(req.user!, params.data.id, parsed.data.response);
    await recordAuditEvent(req, { action: 'meeting.rsvp', entityType: 'CalendarEntry', entityId: meeting.id, metadata: { response: parsed.data.response } });
    return res.json({ meeting });
  } catch (error) {
    return fail(res, error, 'POST /api/app/meetings/:id/rsvp', 'Failed to save your answer');
  }
});

/**
 * @swagger
 * /api/app/meetings/{id}/agenda:
 *   put:
 *     summary: Set the agenda ({ agenda }, null clears it) — organiser only
 *     tags: [Meetings]
 *     responses:
 *       200: { description: "{ meeting }" }
 *       403: { description: Not the organiser }
 */
router.put('/:id/agenda', async (req, res) => {
  const params = idParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  const parsed = agendaSchema.safeParse(req.body ?? {});
  if (!parsed.success) return badRequest(res, parsed.error);
  try {
    const meeting = await setAgenda(req.user!, params.data.id, parsed.data.agenda);
    await recordAuditEvent(req, { action: 'meeting.agenda_set', entityType: 'CalendarEntry', entityId: meeting.id });
    return res.json({ meeting });
  } catch (error) {
    return fail(res, error, 'PUT /api/app/meetings/:id/agenda', 'Failed to save the agenda');
  }
});

/**
 * @swagger
 * /api/app/meetings/{id}/join:
 *   post:
 *     summary: Enter the video room — returns a LiveKit token for you, for this room, for 2 hours. Open from
 *       15 minutes before the start until the meeting ends. The first person in makes it LIVE and the others are told.
 *     tags: [Meetings]
 *     responses:
 *       200: { description: "{ url, token, room, identity, conversationId, title }" }
 *       409: { description: "The room isn't open (code NOT_OPEN, with the reason)" }
 *       503: { description: "Video isn't set up on this server (code VIDEO_OFF)" }
 */
router.post('/:id/join', calendarLimiter, async (req, res) => {
  const params = idParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  try {
    const ticket = await joinMeeting(req.user!, params.data.id);
    await recordAuditEvent(req, { action: 'meeting.joined', entityType: 'CalendarEntry', entityId: params.data.id });
    return res.json(ticket);
  } catch (error) {
    return fail(res, error, 'POST /api/app/meetings/:id/join', 'Failed to open the room');
  }
});

/**
 * @swagger
 * /api/app/meetings/{id}/end:
 *   post:
 *     summary: End the meeting for everyone — organiser only. The room closes; the chat stays.
 *     tags: [Meetings]
 *     responses:
 *       200: { description: "{ meeting }" }
 *       403: { description: Not the organiser }
 */
router.post('/:id/end', async (req, res) => {
  const params = idParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  try {
    const meeting = await endMeeting(req.user!, params.data.id);
    await recordAuditEvent(req, { action: 'meeting.ended', entityType: 'CalendarEntry', entityId: meeting.id });
    return res.json({ meeting });
  } catch (error) {
    return fail(res, error, 'POST /api/app/meetings/:id/end', 'Failed to end the meeting');
  }
});

/**
 * @swagger
 * /api/app/meetings/{id}/guests:
 *   post:
 *     summary: Invite someone from outside the company to the video room — organiser only (D43).
 *       Returns their personal link ONCE (only its hash is kept). They can enter while the meeting is live.
 *     tags: [Meetings]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, required: [name], properties: { name: { type: string, maxLength: 80 }, email: { type: string, format: email } } }
 *     responses:
 *       201: { description: "{ guest: { id, name, email }, link }" }
 *       403: { description: Not the organiser }
 *       409: { description: The meeting is over }
 */
router.post('/:id/guests', calendarLimiter, async (req, res) => {
  const params = idParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  const body = guestSchema.safeParse(req.body);
  if (!body.success) return badRequest(res, body.error);
  try {
    const result = await addGuest(req.user!, params.data.id, { name: body.data.name, email: body.data.email });
    await recordAuditEvent(req, { action: 'meeting.guest_invited', entityType: 'CalendarEntry', entityId: params.data.id, metadata: { guestId: result.guest.id } });
    return res.status(201).json(result);
  } catch (error) {
    return fail(res, error, 'POST /api/app/meetings/:id/guests', 'Failed to invite the guest');
  }
});

/**
 * @swagger
 * /api/app/meetings/{id}/guests/{guestId}:
 *   delete:
 *     summary: Remove a guest — organiser only. Their link stops working and they leave the room.
 *     tags: [Meetings]
 *     responses:
 *       204: { description: Removed }
 *       404: { description: No such guest }
 */
router.delete('/:id/guests/:guestId', async (req, res) => {
  const params = guestParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  try {
    await removeGuest(req.user!, params.data.id, params.data.guestId);
    await recordAuditEvent(req, { action: 'meeting.guest_removed', entityType: 'CalendarEntry', entityId: params.data.id, metadata: { guestId: params.data.guestId } });
    return res.status(204).end();
  } catch (error) {
    return fail(res, error, 'DELETE /api/app/meetings/:id/guests/:guestId', 'Failed to remove the guest');
  }
});

// ─── Documents and Pimon (D44, docs/08) ─────────────────────────────────────

/**
 * @swagger
 * /api/app/meetings/{id}/documents:
 *   get:
 *     summary: The meeting's documents (organiser and attendees only — never guests), with their reading status
 *     tags: [Meetings]
 *     responses:
 *       200: { description: "{ documents: [{ id, fileName, mimeType, sizeBytes, status: PROCESSING|READY|FAILED, failureReason, pageCount, chunkCount, uploadedBy, canRemove }] }" }
 *       404: { description: Not your meeting }
 */
router.get('/:id/documents', async (req, res) => {
  const params = idParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  try {
    return res.json({ documents: await listDocuments(req.user!, params.data.id) });
  } catch (error) {
    return fail(res, error, 'GET /api/app/meetings/:id/documents', 'Failed to load the documents');
  }
});

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: DOC_MAX_BYTES, files: 1, fields: 0 } });

const receiveDocument = (req: express.Request, res: express.Response, next: express.NextFunction) =>
  upload.single('file')(req, res, (error: unknown) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      const tooBig = error.code === 'LIMIT_FILE_SIZE';
      return res.status(tooBig ? 413 : 400).json({ message: tooBig ? 'Documents can be up to 20 MB.' : 'Send one file in a "file" field.' });
    }
    return next(error);
  });

// multer hands us latin1-decoded bytes; browsers send UTF-8. No control characters or slashes.
const cleanFileName = (name: string) =>
  // eslint-disable-next-line no-control-regex
  Buffer.from(name, 'latin1').toString('utf8').replace(/[\u0000-\u001f\u007f/\\]/g, '_').trim().slice(0, 200) || 'document';

/**
 * @swagger
 * /api/app/meetings/{id}/documents:
 *   post:
 *     summary: Attach a document for Pimon to answer from (multipart field "file", up to 20 MB, 20 per meeting).
 *       PDF, Word (.docx), PowerPoint (.pptx) and text (.txt/.md/.csv) — the type is detected from the bytes.
 *       It is read in the background (status PROCESSING → READY or FAILED, pushed as meeting:changed).
 *     tags: [Meetings]
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema: { type: object, properties: { file: { type: string, format: binary } } }
 *     responses:
 *       201: { description: "{ document }" }
 *       400: { description: Already 20 documents }
 *       409: { description: The meeting has ended }
 *       413: { description: Too large }
 *       415: { description: Not a type Pimon reads }
 */
router.post('/:id/documents', chatUploadLimiter, receiveDocument, async (req, res) => {
  const params = idParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  if (!req.file) return res.status(400).json({ message: 'Choose a file to add.' });
  try {
    const document = await addDocument(req.user!, params.data.id, { buffer: req.file.buffer, fileName: cleanFileName(req.file.originalname) });
    await recordAuditEvent(req, { action: 'meeting.document_added', entityType: 'CalendarEntry', entityId: params.data.id, metadata: { documentId: document.id } });
    return res.status(201).json({ document });
  } catch (error) {
    return fail(res, error, 'POST /api/app/meetings/:id/documents', 'Failed to add the document');
  }
});

/**
 * @swagger
 * /api/app/meetings/{id}/documents/{documentId}/file:
 *   get:
 *     summary: Download a meeting document. Access is re-checked on every request.
 *     tags: [Meetings]
 *     responses:
 *       200: { description: The file (always as a download) }
 *       404: { description: Not found, or not your meeting }
 */
router.get('/:id/documents/:documentId/file', async (req, res) => {
  const params = documentParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  try {
    const doc = await documentFile(req.user!, params.data.id, params.data.documentId);
    const asciiName = doc.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    res.setHeader('Content-Type', doc.mimeType);
    res.setHeader('Content-Length', String(doc.sizeBytes));
    res.setHeader('Content-Disposition', `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(doc.fileName)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, no-store');
    const stream = openFile(doc.storageKey);
    stream.on('error', (error) => {
      console.error('Meeting document read failed:', error);
      if (res.headersSent) return void res.destroy();
      for (const header of ['Content-Type', 'Content-Length', 'Content-Disposition', 'Cache-Control']) res.removeHeader(header);
      res.status(404).json({ message: 'Document not found' });
    });
    return stream.pipe(res);
  } catch (error) {
    return fail(res, error, 'GET /api/app/meetings/:id/documents/:documentId/file', 'Failed to load the document');
  }
});

/**
 * @swagger
 * /api/app/meetings/{id}/documents/{documentId}:
 *   delete:
 *     summary: Remove a document — the person who added it, or the organiser. Pimon stops using it at once.
 *     tags: [Meetings]
 *     responses:
 *       204: { description: Removed }
 *       403: { description: Not yours to remove }
 *       404: { description: Not found }
 */
router.delete('/:id/documents/:documentId', async (req, res) => {
  const params = documentParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  try {
    await removeDocument(req.user!, params.data.id, params.data.documentId);
    await recordAuditEvent(req, { action: 'meeting.document_removed', entityType: 'CalendarEntry', entityId: params.data.id, metadata: { documentId: params.data.documentId } });
    return res.status(204).end();
  } catch (error) {
    return fail(res, error, 'DELETE /api/app/meetings/:id/documents/:documentId', 'Failed to remove the document');
  }
});

/**
 * @swagger
 * /api/app/meetings/{id}/asks:
 *   get:
 *     summary: Questions to Pimon in this meeting that you can see — the shared ones and your own private ones (latest 50)
 *     tags: [Meetings]
 *     responses:
 *       200: { description: "{ asks: [{ id, question, shared, status: PENDING|ANSWERED|FAILED, answer, sources: [{ n, kind, fileName, page, quote }], asker, createdAt }] }" }
 */
router.get('/:id/asks', async (req, res) => {
  const params = idParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  try {
    return res.json({ asks: await listAsks(req.user!, params.data.id) });
  } catch (error) {
    return fail(res, error, 'GET /api/app/meetings/:id/asks', 'Failed to load Pimon’s answers');
  }
});

/**
 * @swagger
 * /api/app/meetings/{id}/asks:
 *   post:
 *     summary: Ask Pimon about this meeting — answered from its documents, agenda, details and recent chat, with sources.
 *       Private (default) = only you see it; shared = everyone in the meeting. Answered in the background
 *       (pushed as meeting:ask). One open question per person, three per meeting; the same shared question
 *       within 30 s returns the earlier one.
 *     tags: [Meetings]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, required: [question], properties: { question: { type: string, maxLength: 500 }, shared: { type: boolean, default: false } } }
 *     responses:
 *       202: { description: "{ ask, duplicate: false } — being answered" }
 *       200: { description: "{ ask, duplicate: true } — the same shared question was just asked" }
 *       409: { description: Your last question is still being answered }
 *       429: { description: Pimon is answering 3 questions in this meeting (or you're asking too fast) }
 */
router.post('/:id/asks', pimonChatLimiter, async (req, res) => {
  const params = idParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  const body = askSchema.safeParse(req.body);
  if (!body.success) return badRequest(res, body.error);
  try {
    const result = await askPimon(req.user!, params.data.id, body.data);
    return res.status(result.duplicate ? 200 : 202).json(result);
  } catch (error) {
    return fail(res, error, 'POST /api/app/meetings/:id/asks', 'Failed to ask Pimon');
  }
});

/**
 * @swagger
 * /api/app/meetings/{id}/ring:
 *   post:
 *     summary: Ring the people who haven't joined a live meeting or call yet (only those who are free, unless it's urgent)
 *     tags: [Meetings]
 *     responses:
 *       200: { description: "{ ringing: [{ userId, name }], notRung: [{ userId, name, state }] }" }
 *       404: { description: Not found, or not one you're in }
 *       409: { description: "NOT_OPEN — the room isn't open" }
 *       429: { description: Rate limited }
 */
router.post('/:id/ring', callLimiter, async (req, res) => {
  const params = idParams.safeParse(req.params);
  if (!params.success) return badRequest(res, params.error);
  try {
    return res.json(await ringAgain(req.user!, params.data.id));
  } catch (error) {
    return fail(res, error, 'POST /api/app/meetings/:id/ring', 'Failed to ring them');
  }
});

export default router;
