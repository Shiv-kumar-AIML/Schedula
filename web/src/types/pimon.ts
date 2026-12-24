export interface PimonMessage {
  id: string
  conversation_id: string
  role: 'user' | 'assistant'
  content: string | null
  created_at: string
  // Client-only: what Pimon did to produce this reply (kept for the live session, not reloaded).
  tools?: PimonToolActivity[]
}

export interface PimonToolActivity {
  name: string
  label: string
  done: boolean
}

/**
 * A change Pimon proposed (api/src/routes/app/approvals.ts). Nothing happens until the person
 * presses Confirm; summary/details/resultText are written by the API's code, never the model.
 */
export interface PimonApproval {
  id: string
  // Who asked: only they can confirm or cancel (in a chat, everyone else just sees it).
  requesterId: string
  conversationId: string
  action: string
  summary: string
  details: string[]
  status: 'PENDING' | 'EXECUTING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'FAILED'
  expiresAt: string
  createdAt: string
  decidedAt: string | null
  resultText: string | null
  resultEntityId: string | null
}

/** A secret shown once after Confirm (e.g. a joining link). Kept in memory only, never stored. */
export interface ApprovalReveal {
  label: string
  url: string
}

export interface PimonConversation {
  id: string
  title: string | null
  status: string
  created_at: string
  updated_at: string
}

// Frames of POST /api/app/ai/chat/stream (see api/src/routes/app/ai.ts).
export type PimonStreamFrame =
  | { type: 'conversation_id'; conversationId: string }
  | { type: 'user_message'; message: PimonMessage }
  | { type: 'content'; delta: string }
  | { type: 'tool_start'; name: string; label: string | null }
  | { type: 'tool_end'; name: string }
  | { type: 'approval_required'; approval: PimonApproval }
  | { type: 'reset' }
  | { type: 'done'; message: PimonMessage }
  | { type: 'error'; message: string }
