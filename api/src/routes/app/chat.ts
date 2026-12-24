import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { callLimiter, chatMessageLimiter, chatUploadLimiter, pimonMentionLimiter } from '../../middleware/rateLimiters';
import { emitToUsers, onlineUserIds } from '../../realtime/socket';
import {
  ChatError,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MESSAGE_MAX_LENGTH,
  accessibleConversation,
  accessibleMessage,
  activeMemberIds,
  cleanupAbandonedUploads,
  conversationMembers,
  conversationSummary,
  createGroup,
  getOrCreateDirect,
  isSingleEmoji,
  listConversations,
  listFiles,
  listMessages,
  loadMessageDto,
  markRead,
  pushMessage,
  recipientIds,
  refreshLastMessage,
  sendMessage,
  softDeleteMessage,
  toggleReaction,
} from '../../services/ChatService';
import { recordAuditEvent } from '../../services/AuditEventService';
import { startCall } from '../../services/CallService';
import { MeetingError } from '../../services/MeetingService';
import { answerInChat, isForPimon, mentionsPimon } from '../../services/PimonChatService';
import { deleteFile, newStorageKey, openFile, putFile } from '../../services/StorageService';
import { detectFileType } from '../../utils/fileType';

// Team chat: team channels, direct messages and groups, with files and reactions
// (docs/14_TEAM_CHAT.md). Mounted behind authenticateUser. Writes go through here; the socket
// (realtime/socket.ts) only pushes the results to everyone who should see them.

const router = express.Router();

const MAX_FILE_BYTES = 25 * 1024 * 1024;

const uuid = (label: string) => z.string().uuid(`Invalid ${label} format`);
const conversationParams = z.object({ id: uuid('conversation ID') });
const messageParams = z.object({ id: uuid('message ID') });
const attachmentParams = z.object({ id: uuid('attachment ID') });

const directSchema = z.object({ userId: uuid('user ID') });
const groupSchema = z.object({
  title: z.string().trim().max(80, 'Keep the name under 80 characters').nullish(),
  userIds: z.array(uuid('user ID')).min(1, 'Pick at least one person').max(49, 'A group can have up to 50 people'),
});
const renameSchema = z.object({ title: z.string().trim().min(1, 'Name is required').max(80) });
const addMembersSchema = z.object({ userIds: z.array(uuid('user ID')).min(1).max(49) });
const messagesQuery = z.object({
  before: uuid('cursor').optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
});
const sendSchema = z.object({
  body: z.string().max(MESSAGE_MAX_LENGTH, 'Message is too long').optional().default(''),
  attachmentIds: z.array(uuid('attachment ID')).max(MAX_ATTACHMENTS_PER_MESSAGE, `Up to ${MAX_ATTACHMENTS_PER_MESSAGE} files per message`).optional().default([]),
  replyToId: uuid('message ID').nullish(),
  // Echoed back so the sender's optimistic message can be matched with the saved one.
  clientId: z.string().max(64).optional(),
});
const editSchema = z.object({ body: z.string().trim().min(1, 'Message is empty').max(MESSAGE_MAX_LENGTH, 'Message is too long') });
const reactionSchema = z.object({ emoji: z.string().refine(isSingleEmoji, 'Pick a single emoji') });

const callSchema = z.object({ title: z.string().trim().max(200, 'Keep the title under 200 characters').nullish(), urgent: z.boolean().default(false) }).strict();

const NOT_FOUND = { message: 'Conversation not found' };

const validationError = (res: Response, error: z.ZodError) => res.status(400).json({ message: error.issues[0]?.message ?? 'Validation Error', errors: error.issues });

const fail = (res: Response, error: unknown, route: string, fallback: string) => {
  if (error instanceof ChatError) return res.status(error.status).json({ message: error.message });
  if (error instanceof MeetingError) return res.status(error.status).json({ message: error.message, code: error.code });
  console.error(`Error in ${route}:`, error);
  return res.status(500).json({ message: fallback });
};

/** Tell these people their conversation list changed (new chat, rename, members). */
const notifyListChanged = (organizationId: string, userIds: string[], conversationId: string) =>
  emitToUsers(organizationId, userIds, 'conversation:changed', { conversationId });

/**
 * @swagger
 * /api/app/chat/conversations:
 *   get:
 *     summary: The signed-in user's conversations — their teams' channels, direct messages and
 *       groups — newest activity first, with unread counts.
 *     tags: [Chat]
 *     responses:
 *       200: { description: "{ conversations, onlineUserIds }" }
 */
router.get('/conversations', async (req, res) => {
  try {
    const [conversations, online] = await Promise.all([listConversations(req.user!), onlineUserIds(req.user!.organizationId)]);
    return res.json({ conversations, onlineUserIds: online });
  } catch (error) {
    return fail(res, error, 'GET /api/app/chat/conversations', 'Failed to load conversations');
  }
});

/**
 * @swagger
 * /api/app/chat/conversations/direct:
 *   post:
 *     summary: Open the direct conversation with a colleague (created on first use).
 *     tags: [Chat]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, required: [userId], properties: { userId: { type: string, format: uuid } } }
 *     responses:
 *       200: { description: "{ conversation } — already existed" }
 *       201: { description: "{ conversation } — created" }
 *       400: { description: Yourself, or not an active member of this workspace }
 */
router.post('/conversations/direct', chatMessageLimiter, async (req, res) => {
  const parsed = directSchema.safeParse(req.body);
  if (!parsed.success) return validationError(res, parsed.error);
  const user = req.user!;
  if (parsed.data.userId === user.id) return res.status(400).json({ message: 'Pick someone other than yourself.' });
  try {
    if (!(await activeMemberIds(user.organizationId, [parsed.data.userId])).length) {
      return res.status(400).json({ message: 'That person is not in this company.' });
    }
    const { id, created } = await getOrCreateDirect(user, parsed.data.userId);
    if (created) notifyListChanged(user.organizationId, [user.id, parsed.data.userId], id);
    return res.status(created ? 201 : 200).json({ conversation: await conversationSummary(user, id) });
  } catch (error) {
    return fail(res, error, 'POST /api/app/chat/conversations/direct', 'Failed to open the conversation');
  }
});

/**
 * @swagger
 * /api/app/chat/conversations/group:
 *   post:
 *     summary: Start a group conversation with colleagues.
 *     tags: [Chat]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [userIds]
 *             properties:
 *               title: { type: string, maxLength: 80, nullable: true }
 *               userIds: { type: array, items: { type: string, format: uuid }, minItems: 1, maxItems: 49 }
 *     responses:
 *       201: { description: "{ conversation }" }
 *       400: { description: Someone is not in this workspace }
 */
router.post('/conversations/group', chatMessageLimiter, async (req, res) => {
  const parsed = groupSchema.safeParse(req.body);
  if (!parsed.success) return validationError(res, parsed.error);
  const user = req.user!;
  const wanted = [...new Set(parsed.data.userIds)].filter((id) => id !== user.id);
  if (!wanted.length) return res.status(400).json({ message: 'Pick at least one other person.' });
  try {
    const valid = await activeMemberIds(user.organizationId, wanted);
    if (valid.length !== wanted.length) return res.status(400).json({ message: 'Everyone in a group must be in this company.' });
    const { id } = await createGroup(user, parsed.data.title || null, wanted);
    notifyListChanged(user.organizationId, [user.id, ...wanted], id);
    return res.status(201).json({ conversation: await conversationSummary(user, id) });
  } catch (error) {
    return fail(res, error, 'POST /api/app/chat/conversations/group', 'Failed to create the group');
  }
});

// Resolves :id to a conversation the user can access, or answers 400/404.
const withConversation = async (req: Request, res: Response, next: NextFunction) => {
  const parsed = conversationParams.safeParse(req.params);
  if (!parsed.success) return validationError(res, parsed.error);
  try {
    const conversation = await accessibleConversation(req.user!, parsed.data.id);
    if (!conversation) return res.status(404).json(NOT_FOUND);
    res.locals.conversation = conversation;
    next();
  } catch (error) {
    return fail(res, error, `${req.method} ${req.originalUrl}`, 'Failed to load the conversation');
  }
};

/**
 * @swagger
 * /api/app/chat/conversations/{id}:
 *   get:
 *     summary: One conversation with its members and their read marks.
 *     tags: [Chat]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: "{ conversation, members }" }
 *       404: { description: Not found, or not yours to see }
 */
router.get('/conversations/:id', withConversation, async (req, res) => {
  try {
    const [conversation, members] = await Promise.all([conversationSummary(req.user!, res.locals.conversation.id), conversationMembers(res.locals.conversation)]);
    return res.json({ conversation, members });
  } catch (error) {
    return fail(res, error, 'GET /api/app/chat/conversations/:id', 'Failed to load the conversation');
  }
});

/**
 * @swagger
 * /api/app/chat/conversations/{id}:
 *   patch:
 *     summary: Rename a group conversation (any member).
 *     tags: [Chat]
 *     responses:
 *       200: { description: "{ conversation }" }
 *       400: { description: Not a group }
 *       404: { description: Not found }
 */
router.patch('/conversations/:id', withConversation, async (req, res) => {
  const parsed = renameSchema.safeParse(req.body);
  if (!parsed.success) return validationError(res, parsed.error);
  const conversation = res.locals.conversation;
  if (conversation.kind !== 'GROUP') return res.status(400).json({ message: 'Only group conversations can be renamed.' });
  try {
    await prisma.conversation.update({ where: { id: conversation.id }, data: { title: parsed.data.title } });
    notifyListChanged(req.user!.organizationId, await recipientIds(conversation), conversation.id);
    return res.json({ conversation: await conversationSummary(req.user!, conversation.id) });
  } catch (error) {
    return fail(res, error, 'PATCH /api/app/chat/conversations/:id', 'Failed to rename the group');
  }
});

/**
 * @swagger
 * /api/app/chat/conversations/{id}/members:
 *   post:
 *     summary: Add people to a group conversation (any member).
 *     tags: [Chat]
 *     responses:
 *       200: { description: "{ members }" }
 *       400: { description: Not a group, or someone isn't in this workspace }
 */
router.post('/conversations/:id/members', withConversation, async (req, res) => {
  const parsed = addMembersSchema.safeParse(req.body);
  if (!parsed.success) return validationError(res, parsed.error);
  const conversation = res.locals.conversation;
  const { organizationId } = req.user!;
  if (conversation.kind !== 'GROUP') return res.status(400).json({ message: 'People can only be added to group conversations.' });
  const wanted = [...new Set(parsed.data.userIds)];
  try {
    const valid = await activeMemberIds(organizationId, wanted);
    if (valid.length !== wanted.length) return res.status(400).json({ message: 'Everyone in a group must be in this company.' });
    await prisma.$transaction(
      wanted.map((userId) =>
        prisma.conversationMember.upsert({
          where: { conversationId_userId: { conversationId: conversation.id, userId } },
          create: { conversationId: conversation.id, userId },
          update: { leftAt: null },
        }),
      ),
    );
    notifyListChanged(organizationId, await recipientIds(conversation), conversation.id);
    return res.json({ members: await conversationMembers(conversation) });
  } catch (error) {
    return fail(res, error, 'POST /api/app/chat/conversations/:id/members', 'Failed to add people');
  }
});

/**
 * @swagger
 * /api/app/chat/conversations/{id}/leave:
 *   post:
 *     summary: Leave a group conversation. (Team channels follow team membership; direct
 *       conversations can't be left.)
 *     tags: [Chat]
 *     responses:
 *       200: { description: Left }
 *       400: { description: Not a group }
 */
router.post('/conversations/:id/leave', withConversation, async (req, res) => {
  const conversation = res.locals.conversation;
  const user = req.user!;
  if (conversation.kind !== 'GROUP') return res.status(400).json({ message: 'Only group conversations can be left.' });
  try {
    await prisma.conversationMember.update({
      where: { conversationId_userId: { conversationId: conversation.id, userId: user.id } },
      data: { leftAt: new Date() },
    });
    notifyListChanged(user.organizationId, [user.id, ...(await recipientIds(conversation))], conversation.id);
    return res.json({ ok: true });
  } catch (error) {
    return fail(res, error, 'POST /api/app/chat/conversations/:id/leave', 'Failed to leave the group');
  }
});

/**
 * @swagger
 * /api/app/chat/conversations/{id}/messages:
 *   get:
 *     summary: Messages, oldest first, in pages of up to 100. Pass `before` (a message id) for
 *       the page before it.
 *     tags: [Chat]
 *     parameters:
 *       - { in: query, name: before, schema: { type: string, format: uuid } }
 *       - { in: query, name: limit, schema: { type: integer, minimum: 1, maximum: 100, default: 50 } }
 *     responses:
 *       200: { description: "{ messages, hasMore }" }
 *       404: { description: Not found }
 */
router.get('/conversations/:id/messages', withConversation, async (req, res) => {
  const parsed = messagesQuery.safeParse(req.query);
  if (!parsed.success) return validationError(res, parsed.error);
  try {
    return res.json(await listMessages(res.locals.conversation.id, parsed.data));
  } catch (error) {
    return fail(res, error, 'GET /api/app/chat/conversations/:id/messages', 'Failed to load messages');
  }
});

/**
 * @swagger
 * /api/app/chat/conversations/{id}/messages:
 *   post:
 *     summary: Send a message (text, files uploaded first via /attachments, or both).
 *     tags: [Chat]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               body: { type: string, maxLength: 4000 }
 *               attachmentIds: { type: array, items: { type: string, format: uuid }, maxItems: 10 }
 *               replyToId: { type: string, format: uuid, nullable: true }
 *               clientId: { type: string, description: Echoed back to match an optimistic message }
 *     responses:
 *       201: { description: "{ message, clientId }" }
 *       400: { description: Empty, too long, or a file that isn't yours / already sent }
 *       404: { description: Not found }
 *       429: { description: Rate limited }
 */
router.post('/conversations/:id/messages', chatMessageLimiter, withConversation, pimonMentionLimiter((req) => mentionsPimon(req.body?.body)), async (req, res) => {
  const parsed = sendSchema.safeParse(req.body);
  if (!parsed.success) return validationError(res, parsed.error);
  const conversation = res.locals.conversation;
  const user = req.user!;
  try {
    const message = await sendMessage(user, conversation, parsed.data);
    await pushMessage(conversation, message, 'message:new', parsed.data.clientId ?? null);
    // "@Pimon …", or a reply to Pimon: it answers in the chat (D47). The message is already sent;
    // trouble starting the answer never turns it into an error.
    if (await isForPimon(conversation.id, parsed.data)) {
      await answerInChat(user, conversation, { id: message.id, body: message.body, replyToId: parsed.data.replyToId }, { limited: !!res.locals.pimonLimited }).catch((error) => console.error('Pimon in chat failed to start:', error));
    }
    return res.status(201).json({ message, clientId: parsed.data.clientId ?? null });
  } catch (error) {
    return fail(res, error, 'POST /api/app/chat/conversations/:id/messages', 'Failed to send the message');
  }
});

/**
 * @swagger
 * /api/app/chat/conversations/{id}/call:
 *   post:
 *     summary: Start a call with everyone in this chat, now — or join the one already going. It
 *       rings the people who are free; an urgent call rings everyone. A card in the chat lets
 *       anyone join. Get into the room with POST /meetings/{meetingId}/join.
 *     tags: [Chat]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               title: { type: string, maxLength: 200, description: "What it's about (default: named after the chat)" }
 *               urgent: { type: boolean, default: false, description: "Ring people even if they're busy" }
 *     responses:
 *       200: { description: "{ call: { meetingId, title, created: false, ringing, notRung } } — a call was already going" }
 *       201: { description: "{ call: { meetingId, title, created: true, ringing: [{ userId, name }], notRung: [{ userId, name, state }] } }" }
 *       400: { description: Nobody else in this chat, or too many people }
 *       404: { description: Not found }
 *       429: { description: Rate limited }
 *       503: { description: "VIDEO_OFF — video isn't set up on this server" }
 */
router.post('/conversations/:id/call', callLimiter, withConversation, async (req, res) => {
  const parsed = callSchema.safeParse(req.body ?? {});
  if (!parsed.success) return validationError(res, parsed.error);
  try {
    const call = await startCall(req.user!, { conversationId: res.locals.conversation.id, ...parsed.data });
    if (call.created) await recordAuditEvent(req, { action: 'call.started', entityType: 'CalendarEntry', entityId: call.meetingId, metadata: { urgent: parsed.data.urgent, people: call.ringing.length + call.notRung.length } });
    return res.status(call.created ? 201 : 200).json({ call });
  } catch (error) {
    return fail(res, error, 'POST /api/app/chat/conversations/:id/call', 'Failed to start the call');
  }
});

/**
 * @swagger
 * /api/app/chat/conversations/{id}/read:
 *   post:
 *     summary: Mark the conversation read up to now.
 *     tags: [Chat]
 *     responses:
 *       200: { description: "{ lastReadAt }" }
 */
router.post('/conversations/:id/read', withConversation, async (req, res) => {
  const conversation = res.locals.conversation;
  const user = req.user!;
  try {
    const lastReadAt = await markRead(user, conversation);
    // Other tabs clear their badge; in direct messages the other person sees "Seen".
    emitToUsers(user.organizationId, await recipientIds(conversation), 'conversation:read', { conversationId: conversation.id, userId: user.id, lastReadAt });
    return res.json({ lastReadAt });
  } catch (error) {
    return fail(res, error, 'POST /api/app/chat/conversations/:id/read', 'Failed to mark as read');
  }
});

/**
 * @swagger
 * /api/app/chat/conversations/{id}/files:
 *   get:
 *     summary: Files shared in the conversation, newest first.
 *     tags: [Chat]
 *     responses:
 *       200: { description: "{ files }" }
 */
router.get('/conversations/:id/files', withConversation, async (_req, res) => {
  try {
    return res.json({ files: await listFiles(res.locals.conversation.id) });
  } catch (error) {
    return fail(res, error, 'GET /api/app/chat/conversations/:id/files', 'Failed to load files');
  }
});

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 0 } });

const receiveFile = (req: Request, res: Response, next: NextFunction) =>
  upload.single('file')(req, res, (error: unknown) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      const message = error.code === 'LIMIT_FILE_SIZE' ? 'Files can be up to 25 MB.' : 'Send one file in a "file" field.';
      return res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ message });
    }
    return next(error);
  });

const cleanFileName = (name: string) => {
  // multer hands us latin1-decoded bytes; filenames from browsers are UTF-8.
  const decoded = Buffer.from(name, 'latin1').toString('utf8');
  // Control characters and path separators are exactly what must not survive into a filename.
  // eslint-disable-next-line no-control-regex
  return decoded.replace(/[\u0000-\u001f\u007f/\\]/g, '_').trim().slice(0, 200) || 'file';
};

/**
 * @swagger
 * /api/app/chat/conversations/{id}/attachments:
 *   post:
 *     summary: Upload one file (multipart field "file", up to 25 MB) to attach to the next
 *       message. Images, PDF, Office documents, ZIP and plain-text formats — detected from the
 *       file's content, not its name.
 *     tags: [Chat]
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema: { type: object, properties: { file: { type: string, format: binary } } }
 *     responses:
 *       201: { description: "{ attachment }" }
 *       413: { description: Too large }
 *       415: { description: File type not allowed }
 *       429: { description: Rate limited }
 */
router.post('/conversations/:id/attachments', chatUploadLimiter, withConversation, receiveFile, async (req, res) => {
  const file = req.file;
  if (!file) return res.status(400).json({ message: 'Choose a file to upload.' });
  const user = req.user!;
  const fileName = cleanFileName(file.originalname);
  const type = detectFileType(file.buffer, fileName);
  if (!type) return res.status(415).json({ message: 'That file type isn’t supported. Share images, PDFs, Office documents, ZIP or text files.' });
  try {
    const storageKey = newStorageKey(user.organizationId);
    await putFile(storageKey, file.buffer);
    const create = () =>
      prisma.messageAttachment.create({
        data: {
          organizationId: user.organizationId,
          conversationId: res.locals.conversation.id,
          uploadedById: user.id,
          fileName,
          mimeType: type.mime,
          sizeBytes: file.size,
          storageKey,
        },
        select: { id: true, fileName: true, mimeType: true, sizeBytes: true, createdAt: true },
      });
    let attachment: Awaited<ReturnType<typeof create>>;
    try {
      attachment = await create();
    } catch (error) {
      // No row → no way to reach the file, so don't leave it on disk.
      await deleteFile(storageKey).catch(() => {});
      throw error;
    }
    void cleanupAbandonedUploads(user.id).catch(() => {});
    return res.status(201).json({ attachment });
  } catch (error) {
    return fail(res, error, 'POST /api/app/chat/conversations/:id/attachments', 'Failed to upload the file');
  }
});

/**
 * @swagger
 * /api/app/chat/attachments/{id}:
 *   get:
 *     summary: Download a shared file. Access is re-checked on every request — leaving the team
 *       or group ends it. Images are shown inline; `?download=1` forces a download.
 *     tags: [Chat]
 *     responses:
 *       200: { description: The file }
 *       404: { description: Not found, or not yours to see }
 */
router.get('/attachments/:id', async (req, res) => {
  const parsed = attachmentParams.safeParse(req.params);
  if (!parsed.success) return validationError(res, parsed.error);
  const user = req.user!;
  try {
    const attachment = await prisma.messageAttachment.findFirst({
      where: { id: parsed.data.id, organizationId: user.organizationId },
      select: { conversationId: true, messageId: true, uploadedById: true, fileName: true, mimeType: true, sizeBytes: true, storageKey: true },
    });
    // An unsent upload is visible only to its uploader.
    const visible = attachment && (attachment.messageId || attachment.uploadedById === user.id) && (await accessibleConversation(user, attachment.conversationId));
    if (!attachment || !visible) return res.status(404).json({ message: 'File not found' });

    const inline = attachment.mimeType.startsWith('image/') && req.query.download !== '1';
    const asciiName = attachment.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    res.setHeader('Content-Type', attachment.mimeType);
    res.setHeader('Content-Length', String(attachment.sizeBytes));
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(attachment.fileName)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    // The web app (another port on the same site) shows images with <img>.
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    const stream = openFile(attachment.storageKey);
    stream.on('error', (error) => {
      console.error('Chat file read failed:', error);
      if (res.headersSent) return void res.destroy();
      // The file headers above describe bytes that don't exist: drop them before the JSON 404.
      for (const header of ['Content-Type', 'Content-Length', 'Content-Disposition', 'Cache-Control']) res.removeHeader(header);
      res.status(404).json({ message: 'File not found' });
    });
    stream.pipe(res);
  } catch (error) {
    return fail(res, error, 'GET /api/app/chat/attachments/:id', 'Failed to load the file');
  }
});

/**
 * @swagger
 * /api/app/chat/messages/{id}:
 *   patch:
 *     summary: Edit your own message.
 *     tags: [Chat]
 *     responses:
 *       200: { description: "{ message }" }
 *       403: { description: Not your message }
 *       404: { description: Not found }
 */
router.patch('/messages/:id', chatMessageLimiter, async (req, res) => {
  const params = messageParams.safeParse(req.params);
  if (!params.success) return validationError(res, params.error);
  const body = editSchema.safeParse(req.body);
  if (!body.success) return validationError(res, body.error);
  const user = req.user!;
  try {
    const found = await accessibleMessage(user, params.data.id);
    if (!found || found.message.deletedAt) return res.status(404).json({ message: 'Message not found' });
    // Pimon's replies and call cards are written by Skedula: they can be deleted, not reworded.
    if (found.message.kind === 'PIMON' || found.message.kind === 'CALL') return res.status(403).json({ message: 'This message can’t be edited.' });
    if (found.message.authorId !== user.id) return res.status(403).json({ message: 'You can only edit your own messages.' });
    await prisma.message.update({ where: { id: found.message.id }, data: { body: body.data.body, editedAt: new Date() } });
    await refreshLastMessage(found.conversation.id);
    const message = await loadMessageDto(found.message.id);
    emitToUsers(user.organizationId, await recipientIds(found.conversation), 'message:updated', { conversationId: found.conversation.id, message });
    return res.json({ message });
  } catch (error) {
    return fail(res, error, 'PATCH /api/app/chat/messages/:id', 'Failed to edit the message');
  }
});

/**
 * @swagger
 * /api/app/chat/messages/{id}:
 *   delete:
 *     summary: Delete a message — your own, or anyone's if you're a workspace owner or admin.
 *       Its text, files and reactions are removed; "Message deleted" stays in its place.
 *     tags: [Chat]
 *     responses:
 *       200: { description: "{ message }" }
 *       403: { description: Not allowed }
 *       404: { description: Not found }
 */
router.delete('/messages/:id', async (req, res) => {
  const params = messageParams.safeParse(req.params);
  if (!params.success) return validationError(res, params.error);
  const user = req.user!;
  try {
    const found = await accessibleMessage(user, params.data.id);
    if (!found || found.message.deletedAt) return res.status(404).json({ message: 'Message not found' });
    const moderator = user.role === 'OWNER' || user.role === 'ADMIN';
    if (found.message.authorId !== user.id && !moderator) return res.status(403).json({ message: 'You can only delete your own messages.' });
    await softDeleteMessage(found.message.id, found.conversation.id);
    const message = await loadMessageDto(found.message.id);
    emitToUsers(user.organizationId, await recipientIds(found.conversation), 'message:updated', { conversationId: found.conversation.id, message });
    return res.json({ message });
  } catch (error) {
    return fail(res, error, 'DELETE /api/app/chat/messages/:id', 'Failed to delete the message');
  }
});

/**
 * @swagger
 * /api/app/chat/messages/{id}/reactions:
 *   post:
 *     summary: Add your reaction with this emoji, or remove it if it's already there.
 *     tags: [Chat]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, required: [emoji], properties: { emoji: { type: string, example: 👍 } } }
 *     responses:
 *       200: { description: "{ reactions }" }
 *       400: { description: Not a single emoji }
 *       404: { description: Not found }
 */
router.post('/messages/:id/reactions', chatMessageLimiter, async (req, res) => {
  const params = messageParams.safeParse(req.params);
  if (!params.success) return validationError(res, params.error);
  const body = reactionSchema.safeParse(req.body);
  if (!body.success) return validationError(res, body.error);
  const user = req.user!;
  try {
    const found = await accessibleMessage(user, params.data.id);
    if (!found || found.message.deletedAt) return res.status(404).json({ message: 'Message not found' });
    const reactions = await toggleReaction(found.message.id, user.id, body.data.emoji);
    emitToUsers(user.organizationId, await recipientIds(found.conversation), 'reaction:updated', {
      conversationId: found.conversation.id,
      messageId: found.message.id,
      reactions,
    });
    return res.json({ reactions });
  } catch (error) {
    return fail(res, error, 'POST /api/app/chat/messages/:id/reactions', 'Failed to react');
  }
});

export default router;
