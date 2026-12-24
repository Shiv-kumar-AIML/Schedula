import { io, type Socket } from 'socket.io-client'
import { API_URL, refreshSession } from '@/lib/api'

// One Socket.IO connection per signed-in workspace, for chat push (api/src/realtime/socket.ts).
// It's push-only: everything the user does goes through the REST API; the socket delivers
// what others did. Auth is the same httpOnly cookie the API uses — nothing is stored here.

export type RealtimeEvent =
  | 'message:new'
  | 'message:updated'
  | 'reaction:updated'
  | 'conversation:read'
  | 'conversation:changed'
  | 'typing'
  | 'presence:snapshot'
  | 'presence:update'
  | 'calendar:changed'
  // A new entry in your bell (api services/NotificationService.ts).
  | 'notification:new'
  // A task you're part of changed (api services/TaskService.ts): task lists reload.
  | 'task:changed'
  // A leave you're part of changed (api services/LeaveService.ts): leave pages reload.
  | 'leave:changed'
  // A meeting you're in changed: RSVP, agenda, started or ended (api services/MeetingService.ts).
  | 'meeting:changed'
  // A question to Pimon in a meeting was asked or answered (api services/MeetingAskService.ts):
  // private ones go to the asker only, shared ones to everyone in the meeting.
  | 'meeting:ask'
  // Someone is calling you (api services/CallService.ts), and you answered or declined it here or
  // in another tab.
  | 'call:ringing'
  | 'call:stopped'

export const REALTIME_EVENTS: RealtimeEvent[] = [
  'message:new',
  'message:updated',
  'reaction:updated',
  'conversation:read',
  'conversation:changed',
  'typing',
  'presence:snapshot',
  'presence:update',
  'calendar:changed',
  'notification:new',
  'task:changed',
  'leave:changed',
  'meeting:changed',
  'meeting:ask',
  'call:ringing',
  'call:stopped',
]

const SOCKET_URL = new URL(API_URL, window.location.href).origin

let socket: Socket | null = null

/** Connects for this workspace and routes every event to `onEvent`. Returns the disconnect. */
export function connectRealtime(onEvent: (event: RealtimeEvent, payload: unknown) => void, onStatus?: (connected: boolean) => void) {
  socket?.disconnect()
  const current = io(SOCKET_URL, {
    withCredentials: true,
    transports: ['websocket', 'polling'],
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10000,
  })
  socket = current

  for (const event of REALTIME_EVENTS) current.on(event, (payload: unknown) => onEvent(event, payload))
  current.on('connect', () => onStatus?.(true))

  // The server refuses with "unauthorized" once the 15-minute access cookie has expired:
  // refresh it (shared single-flight with the API client) and try again, backing off.
  let attempts = 0
  const retryWithFreshSession = async () => {
    if (socket !== current || attempts >= 5) return
    attempts += 1
    if (await refreshSession()) setTimeout(() => socket === current && current.connect(), 500 * attempts)
  }
  current.on('connect', () => {
    attempts = 0
  })
  current.on('connect_error', (error) => {
    onStatus?.(false)
    if (error.message === 'unauthorized') void retryWithFreshSession()
  })
  current.on('disconnect', (reason) => {
    onStatus?.(false)
    // The server ended it (membership re-check failed, or a restart): reconnect with a fresh session.
    if (reason === 'io server disconnect') void retryWithFreshSession()
  })

  return () => {
    if (socket === current) socket = null
    current.disconnect()
  }
}

/** Tell the others in a conversation that you're typing (the server throttles and checks access). */
export const sendTyping = (conversationId: string) => socket?.connected && socket.emit('typing', { conversationId })
