import api from '@/lib/api'
import { useChatStore } from '@/store/useChatStore'
import type { ConversationSummary } from '@/types/chat'

/** The direct conversation with a colleague (created on first use). Returns its id. */
export const openDirectChat = async (userId: string) => {
  const { data } = await api.post<{ conversation: ConversationSummary }>('/chat/conversations/direct', { userId })
  useChatStore.getState().upsertConversation(data.conversation)
  return data.conversation.id
}

/** A team's channel id (the API creates it on first need). Null if you're not in the team. */
export const teamChannelId = async (teamId: string) => {
  await useChatStore.getState().loadConversations()
  return useChatStore.getState().conversations.find((c) => c.team?.id === teamId)?.id ?? null
}
