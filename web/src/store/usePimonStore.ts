import { create } from 'zustand'
import api, { API_URL, readCsrfToken, refreshSession } from '@/lib/api'
import type { ApprovalReveal, PimonApproval, PimonConversation, PimonMessage, PimonStreamFrame, PimonToolActivity } from '@/types/pimon'
import { CALENDAR_CHANGED_EVENT } from '@/components/calendar/entryDraft'

interface PimonState {
  conversations: PimonConversation[]
  activeConversationId: string | null
  messages: PimonMessage[]
  // The reply being streamed right now (shown below the last message).
  streamingText: string
  // "Looking up teams…" while a tool runs.
  progressLabel: string | null
  // Tools run during the current turn, in order.
  activity: PimonToolActivity[]
  sending: boolean
  error: string | null
  // Changes Pimon proposed in this conversation, waiting for (or past) the person's OK.
  approvals: PimonApproval[]

  loadConversations: () => Promise<void>
  openConversation: (id: string | null) => Promise<void>
  renameConversation: (id: string, title: string) => Promise<void>
  // Deletes it and all its messages. Deleting the open one goes back to a new chat.
  deleteConversation: (id: string) => Promise<void>
  send: (message: string) => Promise<void>
  // Confirm or cancel a proposed change. Only ever from here — the person's own session.
  // Resolves with a one-time secret when the action made one (e.g. a joining link).
  decide: (id: string, decision: 'approve' | 'reject') => Promise<ApprovalReveal | null>
}

const STREAM_URL = `${API_URL}/app/ai/chat/stream`

const postStream = (body: unknown) =>
  fetch(STREAM_URL, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': readCsrfToken() ?? '' },
    body: JSON.stringify(body),
  })

// Parses `data: {...}\n\n` frames out of the byte stream.
async function* readFrames(response: Response): AsyncGenerator<PimonStreamFrame> {
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let boundary: number
    while ((boundary = buffer.indexOf('\n\n')) !== -1) {
      const raw = buffer.slice(0, boundary)
      buffer = buffer.slice(boundary + 2)
      const line = raw.split('\n').find((l) => l.startsWith('data: '))
      if (line) yield JSON.parse(line.slice(6)) as PimonStreamFrame
    }
  }
}

/** Bumped on every send and conversation switch; a stream only writes while it owns the latest turn. */
let turn = 0

export const usePimonStore = create<PimonState>((set, get) => ({
  conversations: [],
  activeConversationId: null,
  messages: [],
  streamingText: '',
  progressLabel: null,
  activity: [],
  sending: false,
  error: null,
  approvals: [],

  loadConversations: async () => {
    const { data } = await api.get<PimonConversation[]>('/ai/conversations')
    set({ conversations: data })
  },

  renameConversation: async (id, title) => {
    const { data } = await api.patch<PimonConversation>(`/ai/conversations/${encodeURIComponent(id)}`, { title })
    set((s) => ({ conversations: s.conversations.map((c) => (c.id === id ? { ...c, title: data.title } : c)) }))
  },

  deleteConversation: async (id) => {
    await api.delete(`/ai/conversations/${encodeURIComponent(id)}`)
    set((s) => ({ conversations: s.conversations.filter((c) => c.id !== id) }))
    if (get().activeConversationId === id) await get().openConversation(null)
  },

  openConversation: async (id) => {
    // Switching away from a reply that is still streaming: stop applying its frames here.
    turn += 1
    set({ activeConversationId: id, messages: [], streamingText: '', progressLabel: null, activity: [], error: null, approvals: [], sending: false })
    if (!id) return
    try {
      const [{ data }, approvals] = await Promise.all([
        api.get<PimonMessage[]>(`/ai/conversations/${encodeURIComponent(id)}/messages`),
        api
          .get<{ approvals: PimonApproval[] }>('/approvals', { params: { conversationId: id } })
          .then((r) => r.data.approvals)
          .catch(() => [] as PimonApproval[]),
      ])
      if (get().activeConversationId === id) set({ messages: data, approvals })
    } catch {
      if (get().activeConversationId === id) set({ error: 'This conversation could not be loaded.' })
    }
  },

  decide: async (id, decision) => {
    const update = (a: PimonApproval) => set((s) => ({ approvals: s.approvals.map((x) => (x.id === a.id ? a : x)) }))
    try {
      const { data } = await api.post<{ approval: PimonApproval; reveal?: ApprovalReveal }>(`/approvals/${encodeURIComponent(id)}/${decision}`)
      update(data.approval)
      // Something was added: an open Calendar page reloads.
      if (data.approval.status === 'APPROVED' && data.approval.action.startsWith('calendar')) window.dispatchEvent(new CustomEvent(CALENDAR_CHANGED_EVENT))
      return data.reveal ?? null
    } catch (err) {
      // 409/410 still carry the approval's real state (expired, already decided, no longer valid).
      const body = (err as { response?: { data?: { approval?: PimonApproval } } }).response?.data
      if (body?.approval) update(body.approval)
      throw err
    }
  },

  send: async (message) => {
    if (get().sending) return
    const optimistic: PimonMessage = {
      id: `pending-${Date.now()}`,
      conversation_id: get().activeConversationId ?? '',
      role: 'user',
      content: message,
      created_at: new Date().toISOString(),
    }
    set((s) => ({ sending: true, error: null, streamingText: '', progressLabel: 'Thinking…', activity: [], messages: [...s.messages, optimistic] }))
    const myTurn = ++turn
    // Frames of this reply only apply while the person is still looking at it.
    const live = () => turn === myTurn
    let finished = false

    try {
      const body = { conversationId: get().activeConversationId, message }
      let response = await postStream(body)
      // fetch() gets none of axios' silent refresh — do it here once.
      if (response.status === 401 && (await refreshSession())) response = await postStream(body)
      if (!response.ok || !response.body) {
        const data = await response.json().catch(() => null)
        throw new Error(data?.message || 'Pimon could not answer right now.')
      }

      for await (const frame of readFrames(response)) {
        if (!live()) break
        switch (frame.type) {
          case 'conversation_id':
            set({ activeConversationId: frame.conversationId })
            break
          case 'user_message':
            set((s) => ({ messages: s.messages.map((m) => (m.id === optimistic.id ? frame.message : m)) }))
            break
          case 'content':
            set((s) => ({ streamingText: s.streamingText + frame.delta, progressLabel: null }))
            break
          case 'reset':
            set({ streamingText: '' })
            break
          case 'tool_start':
            set((s) => ({
              progressLabel: frame.label ?? 'Working…',
              activity: [...s.activity, { name: frame.name, label: frame.label ?? frame.name, done: false }],
            }))
            break
          case 'approval_required':
            set((s) => ({ approvals: [...s.approvals.filter((a) => a.id !== frame.approval.id), frame.approval] }))
            break
          case 'tool_end':
            set((s) => {
              const activity = [...s.activity]
              const i = activity.findIndex((a) => a.name === frame.name && !a.done)
              if (i !== -1) activity[i] = { ...activity[i]!, done: true }
              return { activity, progressLabel: 'Thinking…' }
            })
            break
          case 'done':
            finished = true
            set((s) => ({
              messages: [...s.messages, { ...frame.message, tools: s.activity.map((a) => ({ ...a, done: true })) }],
              streamingText: '',
              progressLabel: null,
              activity: [],
            }))
            break
          case 'error':
            finished = true
            set({ error: frame.message, streamingText: '' })
            break
        }
      }
      get().loadConversations().catch(() => {})
      // The connection closed before the reply was complete: don't leave half a reply on screen.
      if (live() && !finished) set({ streamingText: '', activity: [], error: 'The reply was cut off. Please try again.' })
    } catch (err) {
      if (live()) set({ streamingText: '', error: err instanceof Error ? err.message : 'Pimon could not answer right now.' })
    } finally {
      if (live()) set({ sending: false, progressLabel: null })
    }
  },
}))
