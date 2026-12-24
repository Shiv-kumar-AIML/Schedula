import { API_URL } from '@/lib/api'
import type { ChatAttachment, ChatMessage, ConversationSummary } from '@/types/chat'

// Dates, sizes and names for chat, in the viewer's own locale and timezone.

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
const daysAgo = (date: Date) => {
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  const that = new Date(date)
  that.setHours(0, 0, 0, 0)
  return Math.round((start.getTime() - that.getTime()) / 86_400_000)
}

export const timeOfDay = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/** For the conversation list: 4:05 PM · Yesterday · Mon · 12 Nov · 12 Nov 2025. */
export const listTime = (iso: string) => {
  const date = new Date(iso)
  const ago = daysAgo(date)
  if (ago === 0) return timeOfDay(iso)
  if (ago === 1) return 'Yesterday'
  if (ago < 7) return date.toLocaleDateString([], { weekday: 'short' })
  const thisYear = date.getFullYear() === new Date().getFullYear()
  return date.toLocaleDateString([], { day: 'numeric', month: 'short', ...(thisYear ? {} : { year: 'numeric' }) })
}

/** For the separators between days in a conversation. */
export const dayLabel = (iso: string) => {
  const date = new Date(iso)
  const ago = daysAgo(date)
  if (ago === 0) return 'Today'
  if (ago === 1) return 'Yesterday'
  const thisYear = date.getFullYear() === new Date().getFullYear()
  return date.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', ...(thisYear ? {} : { year: 'numeric' }) })
}

export const isSameDay = (a: string, b: string) => sameDay(new Date(a), new Date(b))

export const fullTimestamp = (iso: string) =>
  new Date(iso).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })

export const fileSize = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`
}

export type FileKind = 'image' | 'pdf' | 'document' | 'spreadsheet' | 'presentation' | 'archive' | 'text'

export const fileKind = (mime: string): FileKind => {
  if (mime.startsWith('image/')) return 'image'
  if (mime === 'application/pdf') return 'pdf'
  if (/wordprocessing|msword/.test(mime)) return 'document'
  if (/spreadsheet|ms-excel|csv/.test(mime)) return 'spreadsheet'
  if (/presentation|powerpoint/.test(mime)) return 'presentation'
  if (/zip/.test(mime)) return 'archive'
  return 'text'
}

export const FILE_KIND_LABEL: Record<FileKind, string> = {
  image: 'Image',
  pdf: 'PDF',
  document: 'Document',
  spreadsheet: 'Spreadsheet',
  presentation: 'Slides',
  archive: 'ZIP',
  text: 'Text',
}

// Files are only ever served by the API, which re-checks access on every request.
export const attachmentUrl = (attachment: Pick<ChatAttachment, 'id'>, download = false) =>
  `${API_URL}/app/chat/attachments/${encodeURIComponent(attachment.id)}${download ? '?download=1' : ''}`

export const conversationTitle = (c: Pick<ConversationSummary, 'kind' | 'title' | 'members'>) => {
  if (c.title) return c.title
  if (c.kind === 'DIRECT') return c.members[0]?.name ?? 'Direct message'
  const names = c.members.map((m) => m.name.split(' ')[0])
  return names.length ? (names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', ')) : 'Group'
}

/** You wrote it (or started that call). A reply from Pimon is never yours, even when you asked. */
export const isFromMe = (m: ChatMessage, myId: string | null) => m.kind !== 'PIMON' && m.author.userId === myId

export const PIMON_MENTION = /(^|[^\p{L}\p{N}_@.*`])@pimon(?![\p{L}\p{N}_])/giu

export const firstName = (name: string) => name.split(' ')[0] ?? name

// 1–3 emoji and nothing else → shown large, like most chat apps.
const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}])*\s*){1,3}$/u
export const isEmojiOnly = (text: string) => !!text.trim() && EMOJI_ONLY.test(text.trim())

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '🎉', '🙏', '👀', '🔥', '✅']

export const EMOJI_PALETTE = [
  '😀', '😄', '😁', '😅', '😂', '🙂', '😉', '😊', '😍', '🤩', '😎', '🤔', '🙃', '😴', '😮', '😢',
  '😭', '😤', '🥳', '🤯', '👍', '👎', '👏', '🙌', '🙏', '💪', '👀', '🤝', '✌️', '👋', '❤️', '💜',
  '💙', '🔥', '✨', '🎉', '🚀', '✅', '❌', '⚠️', '💡', '📌', '📎', '📅', '⏰', '☕', '🍕', '🏆',
]
