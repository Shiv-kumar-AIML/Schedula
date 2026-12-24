import { create } from 'zustand'

// Calls ringing for you right now (socket `call:ringing`), newest last. A call leaves the list when
// you answer or decline it (here or in another tab), when it ends, or when it has rung long enough.

export interface IncomingCall {
  id: string
  title: string
  urgent: boolean
  conversationId: string | null
  from: { userId: string; name: string; avatarUrl: string | null }
}

export const RING_MS = 40_000

interface CallState {
  ringing: IncomingCall[]
  ring: (call: IncomingCall) => void
  stop: (id: string) => void
  reset: () => void
}

const timers: Record<string, number> = {}
const clear = (id: string) => {
  window.clearTimeout(timers[id])
  delete timers[id]
}

export const useCallStore = create<CallState>((set, get) => ({
  ringing: [],
  ring: (call) => {
    clear(call.id)
    timers[call.id] = window.setTimeout(() => get().stop(call.id), RING_MS)
    set((s) => ({ ringing: [...s.ringing.filter((c) => c.id !== call.id), call] }))
  },
  stop: (id) => {
    clear(id)
    set((s) => (s.ringing.some((c) => c.id === id) ? { ringing: s.ringing.filter((c) => c.id !== id) } : s))
  },
  reset: () => {
    Object.keys(timers).forEach(clear)
    set({ ringing: [] })
  },
}))
