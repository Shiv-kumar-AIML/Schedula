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
  | { type: 'reset' }
  | { type: 'done'; message: PimonMessage }
  | { type: 'error'; message: string }
