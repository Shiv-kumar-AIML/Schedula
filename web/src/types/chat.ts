import type { PimonApproval } from './pimon'
import type { AskSource, MeetingStatus } from './meeting'

// Team chat as the API returns it (api/src/services/ChatService.ts). Realtime frames are in
// lib/socket.ts.

// MEETING: a meeting's own chat; its members follow the meeting's people (no rename/add/leave).
export type ConversationKind = 'TEAM' | 'DIRECT' | 'GROUP' | 'MEETING'

export interface ChatPerson {
  userId: string
  name: string
  email: string
  avatarUrl: string | null
  isActive?: boolean
}

export interface ConversationSummary {
  id: string
  kind: ConversationKind
  // TEAM: the team's name. GROUP: its name, if it has one. DIRECT: null (use the other person).
  title: string | null
  team: { id: string; name: string; description: string | null; memberCount: number; myRole: 'LEAD' | 'MEMBER' | null } | null
  // MEETING: the meeting this chat belongs to.
  meeting?: { id: string; start: string } | null
  // DIRECT: the other person. GROUP: everyone but you. TEAM: empty.
  members: ChatPerson[]
  memberCount: number
  lastMessageAt: string | null
  lastMessagePreview: string | null
  lastMessageAuthor: { userId: string; name: string } | null
  unreadCount: number
  lastReadAt: string | null
  createdAt: string
}

export interface ConversationMember extends ChatPerson {
  // TEAM: LEAD or MEMBER. Otherwise MEMBER.
  role: string
  lastReadAt: string | null
}

export interface ChatAttachment {
  id: string
  fileName: string
  mimeType: string
  sizeBytes: number
  createdAt: string
}

export interface SharedFile extends ChatAttachment {
  messageId: string
  sharedBy: ChatPerson | null
}

export interface Reaction {
  emoji: string
  count: number
  userIds: string[]
}

// TEXT: a person wrote it. PIMON: Pimon's answer to "@Pimon …" (D47). CALL: a call or meeting
// started or planned from this chat (D46).
export type MessageKind = 'TEXT' | 'PIMON' | 'CALL'

export interface PimonReply {
  // PENDING: still working on it (the body is empty).
  status: 'PENDING' | 'ANSWERED' | 'FAILED'
  sources: AskSource[]
  // Something to confirm. Everyone in the chat sees it; only approval.requesterId can answer it.
  approval: PimonApproval | null
}

export interface ChatCall {
  id: string
  title: string
  // true: a call that started right away. false: a meeting planned from this chat.
  instant: boolean
  urgent: boolean
  status: MeetingStatus
  start: string
  end: string
  allDay: boolean
  startedAt: string | null
  endedAt: string | null
  // Someone besides the caller joined.
  answered: boolean
  peopleIds: string[]
}

export interface ChatMessage {
  id: string
  conversationId: string
  kind: MessageKind
  // PIMON: the person who asked. CALL: the person who started it.
  author: ChatPerson
  pimon: PimonReply | null
  // null on a CALL message: the meeting was removed.
  call: ChatCall | null
  body: string
  createdAt: string
  editedAt: string | null
  deleted: boolean
  attachments: ChatAttachment[]
  reactions: Reaction[]
  replyTo: { id: string; authorId: string; authorName: string; snippet: string; deleted: boolean } | null
  // Client-only, for optimistic sends.
  clientId?: string
  status?: 'sending' | 'failed'
}
