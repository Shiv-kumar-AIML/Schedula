import { create } from 'zustand'
import api from '@/lib/api'
import type { AppNotification, NotificationPreference } from '@/types/employee'

// The bell. Loaded once per workspace by ChatRealtime (which owns the one socket) and kept live
// by its 'notification:new' events; marking read goes through the REST API.
interface NotificationState {
  items: AppNotification[]
  unread: number
  loaded: boolean
  reset: () => void
  load: () => Promise<void>
  push: (n: AppNotification) => void
  markAllRead: () => Promise<void>
  // Kinds whose pop-up the person turned off in Settings → Notifications.
  popupOff: string[]
  loadPreferences: () => Promise<void>
  setPreferences: (prefs: NotificationPreference[]) => void
  wantsPopup: (kind: string) => boolean
}

const popupOffFrom = (prefs: NotificationPreference[]) => prefs.filter((p) => !p.popup).map((p) => p.kind)

export const useNotificationStore = create<NotificationState>((set, get) => ({
  items: [],
  unread: 0,
  loaded: false,
  popupOff: [],
  reset: () => set({ items: [], unread: 0, loaded: false, popupOff: [] }),
  loadPreferences: async () => {
    try {
      const { data } = await api.get<{ preferences: NotificationPreference[] }>('/notifications/preferences')
      set({ popupOff: popupOffFrom(data.preferences) })
    } catch {
      // Pop-ups stay on: missing a setting must never hide something.
    }
  },
  setPreferences: (prefs) => set({ popupOff: popupOffFrom(prefs) }),
  wantsPopup: (kind) => !get().popupOff.includes(kind),
  load: async () => {
    try {
      const { data } = await api.get<{ notifications: AppNotification[]; unreadCount: number }>('/notifications')
      set({ items: data.notifications, unread: data.unreadCount, loaded: true })
    } catch {
      set({ loaded: true })
    }
  },
  push: (n) =>
    set((s) => (s.items.some((i) => i.id === n.id) ? s : { items: [n, ...s.items].slice(0, 30), unread: s.unread + (n.readAt ? 0 : 1) })),
  markAllRead: async () => {
    if (!get().unread) return
    const before = get()
    const now = new Date().toISOString()
    set((s) => ({ unread: 0, items: s.items.map((i) => (i.readAt ? i : { ...i, readAt: now })) }))
    try {
      await api.post('/notifications/read', {})
    } catch {
      set({ items: before.items, unread: before.unread })
    }
  },
}))
