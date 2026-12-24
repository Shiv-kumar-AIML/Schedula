import { create } from 'zustand'
import api from '@/lib/api'
import { isFromMe } from '@/lib/chatFormat'
import type { RealtimeEvent } from '@/lib/socket'
import type { ChatMessage, ChatPerson, ConversationMember, ConversationSummary, Reaction } from '@/types/chat'

// Team chat state. REST loads and writes; realtime events (lib/socket.ts) are applied with
// handleEvent(). Messages are kept per conversation, oldest first.

interface Thread {
  messages: ChatMessage[]
  hasMore: boolean
  loading: boolean
  loaded: boolean
}

type TypingMap = Record<string, Record<string, { name: string; until: number }>>

interface ChatState {
  myId: string | null
  meProfile: ChatPerson | null
  conversations: ConversationSummary[]
  listLoaded: boolean
  threads: Record<string, Thread>
  members: Record<string, ConversationMember[]>
  activeId: string | null
  online: Record<string, true>
  typing: TypingMap
  drafts: Record<string, string>
  connected: boolean

  reset: (me: ChatPerson | null) => void
  setConnected: (connected: boolean) => void
  setActive: (id: string | null) => void
  setDraft: (conversationId: string, text: string) => void
  loadConversations: () => Promise<void>
  loadMembers: (conversationId: string) => Promise<void>
  loadMessages: (conversationId: string) => Promise<void>
  loadOlder: (conversationId: string) => Promise<void>
  send: (conversationId: string, input: { body: string; attachments?: ChatMessage['attachments']; replyTo?: ChatMessage | null }) => Promise<void>
  retry: (conversationId: string, clientId: string) => Promise<void>
  discard: (conversationId: string, clientId: string) => void
  edit: (message: ChatMessage, body: string) => Promise<void>
  remove: (message: ChatMessage) => Promise<void>
  react: (message: ChatMessage, emoji: string) => Promise<void>
  markRead: (conversationId: string) => void
  patchMessage: (conversationId: string, messageId: string, update: (m: ChatMessage) => Partial<ChatMessage>) => void
  upsertConversation: (conversation: ConversationSummary) => void
  // After a reconnect: anything may have been missed, so reload what's on screen.
  resync: () => void
  handleEvent: (event: RealtimeEvent, payload: unknown) => void
}

const emptyThread: Thread = { messages: [], hasMore: false, loading: false, loaded: false }

// Newest activity first; a conversation with no messages sorts by when it was created.
const byActivity = (a: ConversationSummary, b: ConversationSummary) =>
  (b.lastMessageAt ?? b.createdAt).localeCompare(a.lastMessageAt ?? a.createdAt)

const replaceMessage = (messages: ChatMessage[], next: ChatMessage) => messages.map((m) => (m.id === next.id ? { ...next } : m))

let listTimer: number | null = null
const readTimers: Record<string, number> = {}

export const useChatStore = create<ChatState>((set, get) => {
  const patchThread = (conversationId: string, update: (t: Thread) => Partial<Thread>) =>
    set((s) => {
      const thread = s.threads[conversationId] ?? emptyThread
      return { threads: { ...s.threads, [conversationId]: { ...thread, ...update(thread) } } }
    })

  const patchConversation = (conversationId: string, update: (c: ConversationSummary) => Partial<ConversationSummary>) =>
    set((s) => ({
      conversations: s.conversations.map((c) => (c.id === conversationId ? { ...c, ...update(c) } : c)).sort(byActivity),
    }))

  // Many events in a burst (a team rename, several groups) → one list reload.
  const reloadListSoon = () => {
    if (listTimer) window.clearTimeout(listTimer)
    listTimer = window.setTimeout(() => {
      listTimer = null
      void get().loadConversations().catch(() => {})
    }, 250)
  }

  const isViewing = (conversationId: string) => get().activeId === conversationId && document.visibilityState === 'visible'

  const postMessage = async (conversationId: string, pending: ChatMessage) => {
    try {
      const { data } = await api.post<{ message: ChatMessage }>(`/chat/conversations/${encodeURIComponent(conversationId)}/messages`, {
        body: pending.body,
        attachmentIds: pending.attachments.map((a) => a.id),
        replyToId: pending.replyTo?.id ?? null,
        clientId: pending.clientId,
      })
      // The socket may have delivered it already; either way, one copy with the real id.
      patchThread(conversationId, (t) => ({
        messages: t.messages.some((m) => m.id === data.message.id)
          ? t.messages.filter((m) => m.clientId !== pending.clientId || m.id === data.message.id)
          : t.messages.map((m) => (m.clientId === pending.clientId ? data.message : m)),
      }))
      patchConversation(conversationId, () => ({
        lastMessageAt: data.message.createdAt,
        lastMessagePreview: pending.body.trim() || (pending.attachments.length ? `📎 ${pending.attachments[0]!.fileName}` : ''),
        lastMessageAuthor: { userId: data.message.author.userId, name: data.message.author.name },
      }))
    } catch {
      patchThread(conversationId, (t) => ({ messages: t.messages.map((m) => (m.clientId === pending.clientId ? { ...m, status: 'failed' } : m)) }))
    }
  }

  return {
    myId: null,
    meProfile: null,
    conversations: [],
    listLoaded: false,
    threads: {},
    members: {},
    activeId: null,
    online: {},
    typing: {},
    drafts: {},
    connected: false,

    reset: (me) =>
      set({ myId: me?.userId ?? null, meProfile: me, conversations: [], listLoaded: false, threads: {}, members: {}, activeId: null, online: {}, typing: {}, drafts: {}, connected: false }),

    setConnected: (connected) => set({ connected }),

    setActive: (id) => {
      set({ activeId: id })
      if (id) get().markRead(id)
    },

    setDraft: (conversationId, text) => set((s) => ({ drafts: { ...s.drafts, [conversationId]: text } })),

    loadConversations: async () => {
      const { data } = await api.get<{ conversations: ConversationSummary[]; onlineUserIds: string[] }>('/chat/conversations')
      set((s) => ({
        conversations: data.conversations
          // Keep a conversation you're reading at zero unread, whatever the server counted mid-flight.
          .map((c) => (s.activeId === c.id && document.visibilityState === 'visible' ? { ...c, unreadCount: 0 } : c))
          .sort(byActivity),
        listLoaded: true,
        online: Object.fromEntries(data.onlineUserIds.map((id) => [id, true as const])),
      }))
    },

    loadMembers: async (conversationId) => {
      const { data } = await api.get<{ conversation: ConversationSummary; members: ConversationMember[] }>(
        `/chat/conversations/${encodeURIComponent(conversationId)}`,
      )
      set((s) => ({ members: { ...s.members, [conversationId]: data.members } }))
      get().upsertConversation(data.conversation)
    },

    loadMessages: async (conversationId) => {
      const thread = get().threads[conversationId]
      if (thread?.loaded || thread?.loading) return
      patchThread(conversationId, () => ({ loading: true }))
      try {
        const { data } = await api.get<{ messages: ChatMessage[]; hasMore: boolean }>(
          `/chat/conversations/${encodeURIComponent(conversationId)}/messages?limit=50`,
        )
        // Anything that arrived over the socket while this loaded stays.
        patchThread(conversationId, (t) => {
          const known = new Set(data.messages.map((m) => m.id))
          return { messages: [...data.messages, ...t.messages.filter((m) => !known.has(m.id))], hasMore: data.hasMore, loaded: true, loading: false }
        })
      } catch (error) {
        patchThread(conversationId, () => ({ loading: false }))
        throw error
      }
    },

    loadOlder: async (conversationId) => {
      const thread = get().threads[conversationId]
      const oldest = thread?.messages.find((m) => !m.clientId)
      if (!thread?.hasMore || thread.loading || !oldest) return
      patchThread(conversationId, () => ({ loading: true }))
      try {
        const { data } = await api.get<{ messages: ChatMessage[]; hasMore: boolean }>(
          `/chat/conversations/${encodeURIComponent(conversationId)}/messages?limit=50&before=${encodeURIComponent(oldest.id)}`,
        )
        patchThread(conversationId, (t) => ({ messages: [...data.messages, ...t.messages], hasMore: data.hasMore, loading: false }))
      } catch {
        patchThread(conversationId, () => ({ loading: false }))
      }
    },

    send: async (conversationId, { body, attachments = [], replyTo = null }) => {
      const author = get().meProfile
      if (!author) return
      const clientId = `c-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      const pending: ChatMessage = {
        id: clientId,
        clientId,
        status: 'sending',
        conversationId,
        kind: 'TEXT',
        author,
        pimon: null,
        call: null,
        body,
        createdAt: new Date().toISOString(),
        editedAt: null,
        deleted: false,
        attachments,
        reactions: [],
        replyTo: replyTo
          ? { id: replyTo.id, authorId: replyTo.author.userId, authorName: replyTo.kind === 'PIMON' ? 'Pimon' : replyTo.author.name, snippet: replyTo.body.slice(0, 120), deleted: replyTo.deleted }
          : null,
      }
      patchThread(conversationId, (t) => ({ messages: [...t.messages, pending] }))
      patchConversation(conversationId, () => ({ unreadCount: 0 }))
      await postMessage(conversationId, pending)
    },

    retry: async (conversationId, clientId) => {
      const pending = get().threads[conversationId]?.messages.find((m) => m.clientId === clientId)
      if (!pending) return
      patchThread(conversationId, (t) => ({ messages: t.messages.map((m) => (m.clientId === clientId ? { ...m, status: 'sending' } : m)) }))
      await postMessage(conversationId, { ...pending, status: 'sending' })
    },

    discard: (conversationId, clientId) => patchThread(conversationId, (t) => ({ messages: t.messages.filter((m) => m.clientId !== clientId) })),

    edit: async (message, body) => {
      const { data } = await api.patch<{ message: ChatMessage }>(`/chat/messages/${encodeURIComponent(message.id)}`, { body })
      patchThread(message.conversationId, (t) => ({ messages: replaceMessage(t.messages, data.message) }))
    },

    remove: async (message) => {
      const { data } = await api.delete<{ message: ChatMessage }>(`/chat/messages/${encodeURIComponent(message.id)}`)
      patchThread(message.conversationId, (t) => ({ messages: replaceMessage(t.messages, data.message) }))
      reloadListSoon()
    },

    react: async (message, emoji) => {
      const me = get().myId!
      // Optimistic toggle; the server's answer (and the socket) settle the real counts.
      const toggle = (reactions: Reaction[]): Reaction[] => {
        const existing = reactions.find((r) => r.emoji === emoji)
        if (!existing) return [...reactions, { emoji, count: 1, userIds: [me] }]
        const mine = existing.userIds.includes(me)
        const userIds = mine ? existing.userIds.filter((id) => id !== me) : [...existing.userIds, me]
        return userIds.length
          ? reactions.map((r) => (r.emoji === emoji ? { emoji, count: userIds.length, userIds } : r))
          : reactions.filter((r) => r.emoji !== emoji)
      }
      const apply = (reactions: (current: Reaction[]) => Reaction[]) =>
        patchThread(message.conversationId, (t) => ({ messages: t.messages.map((m) => (m.id === message.id ? { ...m, reactions: reactions(m.reactions) } : m)) }))
      apply(toggle)
      try {
        const { data } = await api.post<{ reactions: Reaction[] }>(`/chat/messages/${encodeURIComponent(message.id)}/reactions`, { emoji })
        apply(() => data.reactions)
      } catch (error) {
        apply(toggle)
        throw error
      }
    },

    patchMessage: (conversationId, messageId, update) =>
      patchThread(conversationId, (t) => ({ messages: t.messages.map((m) => (m.id === messageId ? { ...m, ...update(m) } : m)) })),

    // Debounced: a burst of incoming messages while you watch → one request.
    markRead: (conversationId) => {
      patchConversation(conversationId, () => ({ unreadCount: 0 }))
      if (readTimers[conversationId]) window.clearTimeout(readTimers[conversationId])
      readTimers[conversationId] = window.setTimeout(() => {
        delete readTimers[conversationId]
        void api.post(`/chat/conversations/${encodeURIComponent(conversationId)}/read`).catch(() => {})
      }, 400)
    },

    upsertConversation: (conversation) =>
      set((s) => ({
        conversations: (s.conversations.some((c) => c.id === conversation.id)
          ? s.conversations.map((c) => (c.id === conversation.id ? { ...conversation, unreadCount: s.activeId === c.id ? 0 : conversation.unreadCount } : c))
          : [conversation, ...s.conversations]
        ).sort(byActivity),
      })),

    resync: () => {
      const active = get().activeId
      // Reload from the server, but keep messages still sending or failed: they exist only here.
      set((s) => ({
        threads: Object.fromEntries(
          Object.entries(s.threads)
            .map(([id, t]) => [id, { ...emptyThread, messages: t.messages.filter((m) => m.status === 'sending' || m.status === 'failed') }] as const)
            .filter(([, t]) => t.messages.length > 0),
        ),
      }))
      void get().loadConversations().catch(() => {})
      if (active) {
        void get().loadMessages(active).catch(() => {})
        void get().loadMembers(active).catch(() => {})
      }
    },

    handleEvent: (event, payload) => {
      const me = get().myId
      switch (event) {
        case 'message:new': {
          const { conversationId, message, clientId, conversation } = payload as {
            conversationId: string
            message: ChatMessage
            clientId: string | null
            conversation: Pick<ConversationSummary, 'lastMessageAt' | 'lastMessagePreview' | 'lastMessageAuthor'>
          }
          const thread = get().threads[conversationId]
          if (thread?.loaded) {
            patchThread(conversationId, (t) => {
              if (t.messages.some((m) => m.id === message.id)) return {}
              const mine = clientId && t.messages.some((m) => m.clientId === clientId)
              return { messages: mine ? t.messages.map((m) => (m.clientId === clientId ? message : m)) : [...t.messages, message] }
            })
          }
          // Whoever sent it has stopped typing.
          set((s) => {
            const forConversation = { ...(s.typing[conversationId] ?? {}) }
            if (message.kind === 'TEXT') delete forConversation[message.author.userId]
            return { typing: { ...s.typing, [conversationId]: forConversation } }
          })
          if (!get().conversations.some((c) => c.id === conversationId)) {
            reloadListSoon()
            break
          }
          const fromOther = !isFromMe(message, me)
          patchConversation(conversationId, (c) => ({
            ...conversation,
            unreadCount: fromOther && !isViewing(conversationId) ? c.unreadCount + 1 : c.unreadCount,
          }))
          if (fromOther && isViewing(conversationId)) get().markRead(conversationId)
          break
        }
        case 'message:updated': {
          const { conversationId, message, conversation } = payload as {
            conversationId: string
            message: ChatMessage
            conversation?: Pick<ConversationSummary, 'lastMessageAt' | 'lastMessagePreview' | 'lastMessageAuthor'>
          }
          patchThread(conversationId, (t) => ({ messages: replaceMessage(t.messages, message) }))
          // An edit, a delete or Pimon's answer can change the list's preview.
          if (conversation)
            patchConversation(conversationId, (c) => ({
              lastMessageAt: conversation.lastMessageAt,
              lastMessagePreview: conversation.lastMessagePreview,
              // The API names the author only when it's this message's; otherwise the latest one is still theirs.
              lastMessageAuthor: conversation.lastMessageAuthor ?? (c.lastMessageAt === conversation.lastMessageAt ? c.lastMessageAuthor : null),
            }))
          else reloadListSoon()
          break
        }
        case 'reaction:updated': {
          const { conversationId, messageId, reactions } = payload as { conversationId: string; messageId: string; reactions: Reaction[] }
          patchThread(conversationId, (t) => ({ messages: t.messages.map((m) => (m.id === messageId ? { ...m, reactions } : m)) }))
          break
        }
        case 'conversation:read': {
          const { conversationId, userId, lastReadAt } = payload as { conversationId: string; userId: string; lastReadAt: string }
          if (userId === me) patchConversation(conversationId, () => ({ unreadCount: 0, lastReadAt }))
          set((s) =>
            s.members[conversationId]
              ? { members: { ...s.members, [conversationId]: s.members[conversationId]!.map((m) => (m.userId === userId ? { ...m, lastReadAt } : m)) } }
              : {},
          )
          break
        }
        case 'conversation:changed': {
          const { conversationId } = payload as { conversationId?: string }
          reloadListSoon()
          const watching = conversationId ?? get().activeId
          if (watching && get().members[watching]) void get().loadMembers(watching).catch(() => {})
          break
        }
        case 'typing': {
          const { conversationId, userId, name } = payload as { conversationId: string; userId: string; name: string }
          if (userId === me) break
          set((s) => ({
            typing: { ...s.typing, [conversationId]: { ...(s.typing[conversationId] ?? {}), [userId]: { name, until: Date.now() + 4000 } } },
          }))
          break
        }
        case 'presence:snapshot': {
          const { userIds } = payload as { userIds: string[] }
          set({ online: Object.fromEntries(userIds.map((id) => [id, true as const])) })
          break
        }
        case 'presence:update': {
          const { userId, online } = payload as { userId: string; online: boolean }
          set((s) => {
            const next = { ...s.online }
            if (online) next[userId] = true
            else delete next[userId]
            return { online: next }
          })
          break
        }
      }
    },
  }
})

export const totalUnread = (conversations: ConversationSummary[]) => conversations.reduce((sum, c) => sum + c.unreadCount, 0)
