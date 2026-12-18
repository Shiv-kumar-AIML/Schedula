import type http from 'http';
import { parse as parseCookie } from 'cookie';
import { Server, type Socket } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { prisma } from '../lib/prisma';
import { newRedisConnection, redisEnabled } from '../lib/redis';
import { ACCESS_COOKIE, verifyAccessToken } from '../utils/sessionToken';

// Realtime push for chat (docs/14_TEAM_CHAT.md). Socket.IO runs on the API's own HTTP server.
//
// The socket is PUSH ONLY for data: every write (send, edit, react…) goes through the REST
// routes, which validate, check access and save — then call emitToUsers(). The only things a
// client sends over the socket are typing signals.
//
// Who receives an event is computed at send time from current membership (TEAM: TeamMembership,
// DIRECT/GROUP: ConversationMember), and every user listens on a private room for one
// workspace. So being removed from a team stops the pushes immediately — there are no stale
// per-conversation room subscriptions to clean up.

interface SocketData {
  userId: string;
  organizationId: string;
  name: string;
}

type ChatSocket = Socket<Record<string, never>, Record<string, never>, Record<string, never>, SocketData>;

let io: Server | null = null;

const userRoom = (organizationId: string, userId: string) => `user:${organizationId}:${userId}`;
const orgRoom = (organizationId: string) => `org:${organizationId}`;

// Presence is read from the sockets themselves: fetchSockets() asks every API instance (through
// the Redis adapter when REDIS_URL is set, else just this process). No counters to drift, and
// when an instance dies its sockets simply stop being listed.
const socketsIn = async (room: string) => (io ? io.in(room).fetchSockets() : []);

export const onlineUserIds = async (organizationId: string) =>
  [...new Set((await socketsIn(orgRoom(organizationId))).map((s) => (s.data as SocketData).userId))];

/** Push an event to these users' sockets in one workspace. No-op when realtime isn't running (tests). */
export const emitToUsers = (organizationId: string, userIds: Iterable<string>, event: string, payload: unknown) => {
  if (!io) return;
  for (const userId of new Set(userIds)) io.to(userRoom(organizationId, userId)).emit(event, payload);
};

const activeMembership = async (userId: string, organizationId: string) => {
  const membership = await prisma.organizationMembership.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    select: { isActive: true, user: { select: { isActive: true, firstName: true, lastName: true } }, organization: { select: { isActive: true } } },
  });
  if (!membership?.isActive || !membership.user.isActive || !membership.organization.isActive) return null;
  return membership;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPING_THROTTLE_MS = 2000;
const REVALIDATE_MS = 2 * 60_000;

/**
 * `resolveTypingRecipients` is ChatService's access check + recipient list, injected to keep
 * this module free of chat business logic.
 */
export const initRealtime = (
  server: http.Server,
  allowedOrigins: string[],
  resolveTypingRecipients: (user: { id: string; organizationId: string }, conversationId: string) => Promise<string[] | null>,
) => {
  io = new Server(server, {
    cors: { origin: allowedOrigins, credentials: true },
    // Small frames only — data travels over REST.
    maxHttpBufferSize: 16 * 1024,
  });

  // Several API instances share rooms (and so emitToUsers and presence) over Redis pub/sub.
  if (redisEnabled()) {
    io.adapter(createAdapter(newRedisConnection('socket-pub'), newRedisConnection('socket-sub')));
  }

  io.use(async (socket, next) => {
    try {
      // WebSockets aren't covered by CORS: without this check any site could open a socket with
      // the user's cookies (cross-site WebSocket hijacking).
      const origin = socket.handshake.headers.origin;
      if (origin && !allowedOrigins.includes(origin)) return next(new Error('forbidden'));

      const token = parseCookie(socket.handshake.headers.cookie ?? '')[ACCESS_COOKIE];
      const payload = token ? verifyAccessToken(token) : null;
      if (!payload) return next(new Error('unauthorized'));
      if (!payload.org) return next(new Error('no_workspace'));
      const membership = await activeMembership(payload.sub, payload.org);
      if (!membership) return next(new Error('unauthorized'));

      socket.data.userId = payload.sub;
      socket.data.organizationId = payload.org;
      socket.data.name = [membership.user.firstName, membership.user.lastName].filter(Boolean).join(' ');
      next();
    } catch (error) {
      console.error('Socket auth error:', error);
      next(new Error('server_error'));
    }
  });

  io.on('connection', (raw) => {
    const socket = raw as unknown as ChatSocket & Socket;
    const { userId, organizationId, name } = socket.data;
    void socket.join([userRoom(organizationId, userId), orgRoom(organizationId)]);

    // Announcing "online" on every connect is harmless (clients set a flag) and avoids a race
    // between two tabs opening at once.
    socket.to(orgRoom(organizationId)).emit('presence:update', { userId, online: true });
    void onlineUserIds(organizationId)
      .then((userIds) => socket.emit('presence:snapshot', { userIds }))
      .catch((error) => console.error('Presence snapshot failed:', error));

    // Deactivation or removal ends the socket within REVALIDATE_MS, like the next REST call would.
    const revalidate = setInterval(async () => {
      if (!(await activeMembership(userId, organizationId).catch(() => null))) socket.disconnect(true);
    }, REVALIDATE_MS);

    // Access is re-checked on every (throttled) typing signal — no cached grants.
    const lastTyping = new Map<string, number>();

    socket.on('typing', async (data: unknown) => {
      const conversationId = (data as { conversationId?: unknown } | null)?.conversationId;
      if (typeof conversationId !== 'string' || !UUID.test(conversationId)) return;
      const now = Date.now();
      if (now - (lastTyping.get(conversationId) ?? 0) < TYPING_THROTTLE_MS) return;
      lastTyping.set(conversationId, now);
      try {
        const recipients = await resolveTypingRecipients({ id: userId, organizationId }, conversationId);
        if (!recipients) return;
        emitToUsers(
          organizationId,
          recipients.filter((id) => id !== userId),
          'typing',
          { conversationId, userId, name },
        );
      } catch (error) {
        console.error('Typing relay failed:', error);
      }
      if (lastTyping.size > 200) lastTyping.clear();
    });

    socket.on('disconnect', async () => {
      clearInterval(revalidate);
      // Offline only when no other tab or device of theirs is still connected, on any instance.
      try {
        if ((await socketsIn(userRoom(organizationId, userId))).length === 0) {
          io?.to(orgRoom(organizationId)).emit('presence:update', { userId, online: false });
        }
      } catch (error) {
        console.error('Presence update failed:', error);
      }
    });
  });

  return io;
};
