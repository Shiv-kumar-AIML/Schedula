// Team chat as the API returns it (api/src/services/ChatService.ts). Realtime frames are in
// lib/socket.ts.

export type ConversationKind = 'TEAM' | 'DIRECT' | 'GROUP'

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

export interface ChatMessage {
  id: string
  conversationId: string
  author: ChatPerson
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
