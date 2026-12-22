import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { connectRealtime } from '@/lib/socket'
import { CALENDAR_CHANGED_EVENT } from '@/components/calendar/entryDraft'
import { conversationTitle } from '@/lib/chatFormat'
import { fullName } from '@/lib/utils'
import { useChatStore } from '@/store/useChatStore'
import { useNotificationStore } from '@/store/useNotificationStore'
import type { AppNotification } from '@/types/employee'
import { TASKS_CHANGED_EVENT } from '@/types/task'
import { LEAVE_CHANGED_EVENT } from '@/types/leave'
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

    let connectedBefore = false
    const disconnect = connectRealtime(
      (event, payload) => {
        if (event === 'calendar:changed') {
          // Someone added/changed/removed a meeting you're on: the Calendar page reloads, and you hear about it.
          const p = payload as { action: 'added' | 'changed' | 'removed'; title: string; by: string }
          window.dispatchEvent(new CustomEvent(CALENDAR_CHANGED_EVENT, { detail: p }))
          const what = p.action === 'added' ? 'added you to' : p.action === 'changed' ? 'changed' : 'removed'
          if (!useNotificationStore.getState().wantsPopup('calendar.changed')) return
          toast(`${p.by} ${what} “${p.title}”`, { id: `calendar-${p.title}`, action: { label: 'Calendar', onClick: () => go.current('/app/calendar') } })
          return
        }
        if (event === 'leave:changed') {
          window.dispatchEvent(new CustomEvent(LEAVE_CHANGED_EVENT, { detail: payload }))
          return
        }
        if (event === 'task:changed') {
          window.dispatchEvent(new CustomEvent(TASKS_CHANGED_EVENT, { detail: payload }))
          return
        }
        if (event === 'notification:new') {
          const { notification } = payload as { notification: AppNotification }
          useNotificationStore.getState().push(notification)
          if (!useNotificationStore.getState().wantsPopup(notification.kind)) return
          toast(notification.title, { id: `notification-${notification.id}`, description: notification.body ?? undefined })
          return
        }
        useChatStore.getState().handleEvent(event, payload)
        if (event !== 'message:new') return
        const { conversationId, message } = payload as { conversationId: string; message: ChatMessage }
        const viewing = path.current === `/app/chat/${conversationId}` && document.visibilityState === 'visible'
        if (message.author.userId === userId || viewing || !useNotificationStore.getState().wantsPopup('chat.message')) return
        const conversation = useChatStore.getState().conversations.find((c) => c.id === conversationId)
        const where = conversation && conversation.kind !== 'DIRECT' ? ` in ${conversation.kind === 'TEAM' ? '#' : ''}${conversationTitle(conversation)}` : ''
        const text = message.body.trim() || (message.attachments.length ? `📎 ${message.attachments[0]!.fileName}` : '')
        toast(`${message.author.name}${where}`, {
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
    return disconnect
  }, [userId, organizationId])

  return null
}
