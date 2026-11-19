import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { connectRealtime } from '@/lib/socket'
import { conversationTitle } from '@/lib/chatFormat'
import { fullName } from '@/lib/utils'
import { useChatStore } from '@/store/useChatStore'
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

  useEffect(() => {
    if (!userId || !organizationId) return
    const store = useChatStore.getState()
    store.reset({ userId, name, email, avatarUrl })
    void store.loadConversations().catch(() => {})

    let connectedBefore = false
    const disconnect = connectRealtime(
      (event, payload) => {
        useChatStore.getState().handleEvent(event, payload)
        if (event !== 'message:new') return
        const { conversationId, message } = payload as { conversationId: string; message: ChatMessage }
        const viewing = path.current === `/app/chat/${conversationId}` && document.visibilityState === 'visible'
        if (message.author.userId === userId || viewing) return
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
        if (connected && connectedBefore) useChatStore.getState().resync()
        if (connected) connectedBefore = true
      },
    )
    return disconnect
  }, [userId, organizationId, name, email, avatarUrl])

  return null
}
