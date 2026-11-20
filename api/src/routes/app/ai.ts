import express from 'express';
import type { Response } from 'express';
import { z } from 'zod';
import { pimonChatLimiter } from '../../middleware/rateLimiters';
import { AiServiceError, type Actor, aiServiceFetch, aiServiceJson, readAiServiceError } from '../../services/AiServiceClient';

// Pimon's chat, proxied to ai-service. The browser never talks to ai-service directly:
// this router authenticates the user (mounted behind authenticateUser), validates input,
// and forwards with the internal key + the acting user/org headers.

const router = express.Router();

const chatMessageSchema = z.object({
  conversationId: z.string().uuid('Invalid conversationId format').nullish(),
  message: z.string().trim().min(1, 'Message is required').max(4000, 'Message is too long'),
});

const createConversationSchema = z.object({ title: z.string().trim().max(100).nullish() });

// Interpolated into the internal ai-service URL — must be a UUID (see AiServiceClient).
const conversationParamsSchema = z.object({ id: z.string().uuid('Invalid conversation ID format') });

const titleFrom = (message: string) => (message.length > 40 ? `${message.slice(0, 40).trimEnd()}…` : message);

const sendProxyError = (res: Response, error: unknown, route: string) => {
  if (error instanceof AiServiceError) {
    return res.status(error.status).json({ message: 'Pimon could not complete that request.', detail: error.detail });
  }
  console.error(`Error in ${route}:`, error);
  return res.status(502).json({ message: 'Pimon is unavailable right now. Please try again shortly.' });
};

interface ConversationResponse {
  id: string;
}

const ensureConversation = async (actor: Actor, conversationId: string | null | undefined, message: string) => {
  if (conversationId) return conversationId;
  const created = await aiServiceJson<ConversationResponse>(actor, '/internal/conversations', {
    method: 'POST',
    body: { title: titleFrom(message) },
  });
  return created.id;
};

/**
 * @swagger
 * /api/app/ai/conversations:
 *   post:
 *     summary: Start a new Pimon conversation
 *     tags: [Pimon]
 *     responses:
 *       201: { description: Conversation created }
 *       502: { description: ai-service unreachable }
 */
router.post('/conversations', async (req, res) => {
  const parsed = createConversationSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  try {
    const conversation = await aiServiceJson(req.user!, '/internal/conversations', {
      method: 'POST',
      body: { title: parsed.data.title || 'New conversation' },
    });
    return res.status(201).json(conversation);
  } catch (error) {
    return sendProxyError(res, error, 'POST /api/app/ai/conversations');
  }
});

/**
 * @swagger
 * /api/app/ai/conversations:
 *   get:
 *     summary: The signed-in user's Pimon conversations in the current organization
 *     tags: [Pimon]
 *     responses:
 *       200: { description: Conversations, newest first }
 */
router.get('/conversations', async (req, res) => {
  try {
    return res.json(await aiServiceJson(req.user!, '/internal/conversations'));
  } catch (error) {
    return sendProxyError(res, error, 'GET /api/app/ai/conversations');
  }
});

/**
 * @swagger
 * /api/app/ai/conversations/{id}/messages:
 *   get:
 *     summary: Messages of one of the user's conversations
 *     tags: [Pimon]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *     responses:
 *       200: { description: Messages, oldest first }
 *       400: { description: id is not a UUID }
 *       404: { description: Not the user's conversation }
 */
router.get('/conversations/:id/messages', async (req, res) => {
  const parsed = conversationParamsSchema.safeParse(req.params);
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  try {
    return res.json(await aiServiceJson(req.user!, `/internal/conversations/${encodeURIComponent(parsed.data.id)}/messages`));
  } catch (error) {
    return sendProxyError(res, error, 'GET /api/app/ai/conversations/:id/messages');
  }
});

const renameSchema = z.object({ title: z.string().trim().min(1, 'Name is required').max(100, 'Keep the name under 100 characters') });

/**
 * @swagger
 * /api/app/ai/conversations/{id}:
 *   patch:
 *     summary: Rename one of the user's Pimon conversations
 *     tags: [Pimon]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, required: [title], properties: { title: { type: string, maxLength: 100 } } }
 *     responses:
 *       200: { description: The renamed conversation }
 *       400: { description: Validation error }
 *       404: { description: Not the user's conversation }
 */
router.patch('/conversations/:id', async (req, res) => {
  const params = conversationParamsSchema.safeParse(req.params);
  if (!params.success) return res.status(400).json({ message: 'Validation Error', errors: params.error.issues });
  const body = renameSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ message: body.error.issues[0]?.message ?? 'Validation Error', errors: body.error.issues });
  try {
    return res.json(
      await aiServiceJson(req.user!, `/internal/conversations/${encodeURIComponent(params.data.id)}`, { method: 'PATCH', body: { title: body.data.title } }),
    );
  } catch (error) {
    return sendProxyError(res, error, 'PATCH /api/app/ai/conversations/:id');
  }
});

/**
 * @swagger
 * /api/app/ai/conversations/{id}:
 *   delete:
 *     summary: Delete one of the user's Pimon conversations and all its messages
 *     tags: [Pimon]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       204: { description: Deleted }
 *       400: { description: id is not a UUID }
 *       404: { description: Not the user's conversation }
 */
router.delete('/conversations/:id', async (req, res) => {
  const params = conversationParamsSchema.safeParse(req.params);
  if (!params.success) return res.status(400).json({ message: 'Validation Error', errors: params.error.issues });
  try {
    const upstream = await aiServiceFetch(req.user!, `/internal/conversations/${encodeURIComponent(params.data.id)}`, { method: 'DELETE' });
    if (!upstream.ok) throw new AiServiceError(upstream.status, await readAiServiceError(upstream));
    return res.status(204).end();
  } catch (error) {
    return sendProxyError(res, error, 'DELETE /api/app/ai/conversations/:id');
  }
});

/**
 * @swagger
 * /api/app/ai/chat:
 *   post:
 *     summary: Send a message to Pimon and wait for the full reply
 *     tags: [Pimon]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [message]
 *             properties:
 *               conversationId: { type: string, format: uuid, nullable: true, description: Omit to start a new conversation }
 *               message: { type: string, minLength: 1, maxLength: 4000 }
 *     responses:
 *       200: { description: Pimon's reply }
 *       400: { description: Validation error }
 *       429: { description: Rate limited }
 *       502: { description: ai-service unreachable }
 */
router.post('/chat', pimonChatLimiter, async (req, res) => {
  const parsed = chatMessageSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  const { message } = parsed.data;

  try {
    const conversationId = await ensureConversation(req.user!, parsed.data.conversationId, message);
    const generated = await aiServiceJson<{ user_message: unknown; assistant_message: { content?: string } | null }>(
      req.user!,
      `/internal/conversations/${encodeURIComponent(conversationId)}/generate`,
      { method: 'POST', body: { content: message } },
    );
    return res.json({
      conversationId,
      userMessage: generated.user_message,
      assistantMessage: generated.assistant_message,
      reply: generated.assistant_message?.content ?? null,
    });
  } catch (error) {
    return sendProxyError(res, error, 'POST /api/app/ai/chat');
  }
});

/**
 * @swagger
 * /api/app/ai/chat/stream:
 *   post:
 *     summary: Send a message to Pimon and stream the reply as Server-Sent Events
 *     description: >
 *       Frames are `data: {json}`. First `{type:"conversation_id"}`, then ai-service's own
 *       frames — user_message, content (delta), tool_start/tool_end, approval_required (a change Pimon proposed; see /approvals), done, error.
 *     tags: [Pimon]
 *     responses:
 *       200: { description: text/event-stream }
 *       400: { description: Validation error }
 *       502: { description: ai-service unreachable }
 */
router.post('/chat/stream', pimonChatLimiter, async (req, res) => {
  const parsed = chatMessageSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Validation Error', errors: parsed.error.issues });
  const { message } = parsed.data;

  try {
    const conversationId = await ensureConversation(req.user!, parsed.data.conversationId, message);
    const upstream = await aiServiceFetch(req.user!, `/internal/conversations/${encodeURIComponent(conversationId)}/generate/stream`, {
      method: 'POST',
      body: { content: message },
    });
    if (!upstream.ok || !upstream.body) {
      throw new AiServiceError(upstream.status || 502, await readAiServiceError(upstream));
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no'); // nginx must not buffer the stream
    res.flushHeaders();

    // Sent in-band (not as a header) so a brand-new chat learns its id without extra CORS config.
    res.write(`data: ${JSON.stringify({ type: 'conversation_id', conversationId })}\n\n`);

    const reader = upstream.body.getReader();
    req.on('close', () => {
      reader.cancel().catch(() => {});
    });
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(value);
      }
    } finally {
      res.end();
    }
  } catch (error) {
    if (!res.headersSent) return sendProxyError(res, error, 'POST /api/app/ai/chat/stream');
    console.error('Error mid-stream in POST /api/app/ai/chat/stream:', error);
    res.end();
  }
});

export default router;
