import { create } from 'zustand'
import api, { API_URL, readCsrfToken, refreshSession } from '@/lib/api'
import type { PimonConversation, PimonMessage, PimonStreamFrame, PimonToolActivity } from '@/types/pimon'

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

  loadConversations: () => Promise<void>
  openConversation: (id: string | null) => Promise<void>
  send: (message: string) => Promise<void>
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

export const usePimonStore = create<PimonState>((set, get) => ({
  conversations: [],
  activeConversationId: null,
  messages: [],
  streamingText: '',
  progressLabel: null,
  activity: [],
  sending: false,
  error: null,

  loadConversations: async () => {
    const { data } = await api.get<PimonConversation[]>('/ai/conversations')
    set({ conversations: data })
  },

  openConversation: async (id) => {
    set({ activeConversationId: id, messages: [], streamingText: '', activity: [], error: null })
    if (!id) return
    const { data } = await api.get<PimonMessage[]>(`/ai/conversations/${encodeURIComponent(id)}/messages`)
    if (get().activeConversationId === id) set({ messages: data })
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
          case 'tool_end':
            set((s) => {
              const activity = [...s.activity]
              const i = activity.findIndex((a) => a.name === frame.name && !a.done)
              if (i !== -1) activity[i] = { ...activity[i]!, done: true }
              return { activity, progressLabel: 'Thinking…' }
            })
            break
          case 'done':
            set((s) => ({
              messages: [...s.messages, { ...frame.message, tools: s.activity.map((a) => ({ ...a, done: true })) }],
              streamingText: '',
              progressLabel: null,
              activity: [],
            }))
            break
          case 'error':
            set({ error: frame.message })
            break
        }
      }
      get().loadConversations().catch(() => {})
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Pimon could not answer right now.' })
    } finally {
      set({ sending: false, progressLabel: null })
    }
  },
}))
