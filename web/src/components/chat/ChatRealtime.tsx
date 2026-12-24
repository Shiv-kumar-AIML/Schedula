import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { connectRealtime } from '@/lib/socket'
import { CALENDAR_CHANGED_EVENT } from '@/components/calendar/entryDraft'
import { conversationTitle } from '@/lib/chatFormat'
import { notificationLink } from '@/lib/notifications'
import { fullName } from '@/lib/utils'
import { useCallStore, type IncomingCall } from '@/store/useCallStore'
import { useChatStore } from '@/store/useChatStore'
import { useNotificationStore } from '@/store/useNotificationStore'
import type { AppNotification } from '@/types/employee'
import { TASKS_CHANGED_EVENT } from '@/types/task'
import { LEAVE_CHANGED_EVENT } from '@/types/leave'
import { MEETING_ASK_EVENT, MEETINGS_CHANGED_EVENT } from '@/types/meeting'
import type { ChatMessage } from '@/types/chat'

// Mounted once in the app shell: keeps the realtime connection for the active workspace, feeds
// the chat store (so unread badges stay live on every page), and pops a notification for a new
// message unless you're already looking at that conversation.
export default function ChatRealtime() {
  const { me } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const path = useRef(location.pathname)
  // Refs, so navigating between pages never re-runs the effect (and reconnects the socket).
  const go = useRef(navigate)
  useEffect(() => {
    path.current = location.pathname
    go.current = navigate
  }, [location.pathname, navigate])

  const userId = me?.user.id
  const organizationId = me?.organization?.id
  const name = fullName(me?.user.firstName, me?.user.lastName)
  const email = me?.user.email ?? ''
  const avatarUrl = me?.user.avatarUrl ?? null

  // A profile edit only updates how you appear; it must not wipe the chat state or reconnect.
  // (Effects run in order, so the connection effect below reads the current profile.)
  const profile = useRef({ name, email, avatarUrl })
  useEffect(() => {
    profile.current = { name, email, avatarUrl }
    if (userId && useChatStore.getState().myId === userId) useChatStore.setState({ meProfile: { userId, name, email, avatarUrl } })
  }, [userId, name, email, avatarUrl])

  useEffect(() => {
    if (!userId || !organizationId) return
    const store = useChatStore.getState()
    store.reset({ userId, ...profile.current })
    void store.loadConversations().catch(() => {})
    useNotificationStore.getState().reset()
    void useNotificationStore.getState().load()
    void useNotificationStore.getState().loadPreferences()

    useCallStore.getState().reset()
    const answeredToasts = new Set<string>()
    let connectedBefore = false
    const disconnect = connectRealtime(
      (event, payload) => {
        if (event === 'calendar:changed') {
          // Something on your calendar changed: open pages reload. What to tell you comes as a
          // notification (invited, moved, cancelled), so nothing is said twice.
          window.dispatchEvent(new CustomEvent(CALENDAR_CHANGED_EVENT, { detail: payload }))
          return
        }
        if (event === 'call:ringing') {
          const { call, from } = payload as { call: Omit<IncomingCall, 'from'>; from: IncomingCall['from'] }
          useCallStore.getState().ring({ ...call, from })
          return
        }
        if (event === 'call:stopped') {
          useCallStore.getState().stop((payload as { id: string }).id)
          return
        }
        if (event === 'leave:changed') {
          window.dispatchEvent(new CustomEvent(LEAVE_CHANGED_EVENT, { detail: payload }))
          return
        }
        if (event === 'meeting:changed') {
          const changed = payload as { id: string; status?: string }
          if (changed.status === 'ENDED') useCallStore.getState().stop(changed.id)
          window.dispatchEvent(new CustomEvent(MEETINGS_CHANGED_EVENT, { detail: payload }))
          return
        }
        if (event === 'meeting:ask') {
          window.dispatchEvent(new CustomEvent(MEETING_ASK_EVENT, { detail: payload }))
          return
        }
        if (event === 'task:changed') {
          window.dispatchEvent(new CustomEvent(TASKS_CHANGED_EVENT, { detail: payload }))
          return
        }
        if (event === 'notification:new') {
          const { notification } = payload as { notification: AppNotification }
          useNotificationStore.getState().push(notification)
          // A call has its own card (or deliberately stays quiet because you're busy).
          if (notification.kind === 'call.incoming' || !useNotificationStore.getState().wantsPopup(notification.kind)) return
          const to = notificationLink(notification)
          // Already on that meeting's page or in its room: the bell is enough.
          if (to && path.current.startsWith(to) && document.visibilityState === 'visible') return
          toast(notification.title, {
            id: `notification-${notification.id}`,
            description: notification.body ?? undefined,
            ...(to ? { action: { label: 'Open', onClick: () => go.current(to) } } : {}),
          })
          return
        }
        useChatStore.getState().handleEvent(event, payload)
        if (event !== 'message:new' && event !== 'message:updated') return
        const { conversationId, message } = payload as { conversationId: string; message: ChatMessage }
        // Reading it already: on its chat page, or in the call's own room.
        const viewing = (path.current === `/app/chat/${conversationId}` || useChatStore.getState().activeId === conversationId) && document.visibilityState === 'visible'
        if (viewing || message.deleted || !useNotificationStore.getState().wantsPopup('chat.message')) return
        if (message.kind === 'PIMON') {
          // Pimon's answer pops up only for whoever asked, once it's written.
          if (event !== 'message:updated' || message.author.userId !== userId || message.pimon?.status !== 'ANSWERED' || answeredToasts.has(message.id)) return
          answeredToasts.add(message.id)
        } else if (event !== 'message:new' || message.kind === 'CALL' || message.author.userId === userId) return
        const conversation = useChatStore.getState().conversations.find((c) => c.id === conversationId)
        const where = conversation && conversation.kind !== 'DIRECT' ? ` in ${conversation.kind === 'TEAM' ? '#' : ''}${conversationTitle(conversation)}` : ''
        const text = message.body.replace(/\s*\[\d{1,3}\]/g, '').trim() || (message.attachments.length ? `📎 ${message.attachments[0]!.fileName}` : '')
        toast(`${message.kind === 'PIMON' ? 'Pimon answered' : message.author.name}${where}`, {
          id: `chat-${conversationId}`,
          description: text.length > 120 ? `${text.slice(0, 119)}…` : text,
          action: { label: 'Open', onClick: () => go.current(`/app/chat/${conversationId}`) },
        })
      },
      (connected) => {
        useChatStore.getState().setConnected(connected)
        if (connected && connectedBefore) {
          useChatStore.getState().resync()
          void useNotificationStore.getState().load()
        }
        if (connected) connectedBefore = true
      },
    )
    return () => {
      disconnect()
      useCallStore.getState().reset()
    }
  }, [userId, organizationId])

  return null
}
