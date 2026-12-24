import { CornerUpLeft } from 'lucide-react'
import { cn } from '@/lib/utils'
import { decideApproval, type DecideFn } from '@/lib/approvals'
import { firstName, fullTimestamp, timeOfDay } from '@/lib/chatFormat'
import { useChatStore } from '@/store/useChatStore'
import type { ChatMessage } from '@/types/chat'
import { AnswerText, Sources } from '@/components/pimon/Answer'
import ApprovalCard from '@/components/pimon/ApprovalCard'
import { TypingDots } from './TypingIndicator'
import MessageBody from './MessageBody'

// Pimon's answer in a chat (D47, docs/14). Everyone here reads it; it worked with the permissions
// of whoever asked, and only they can confirm what it proposes.
export default function PimonBubble({ message, onJumpTo }: { message: ChatMessage; onJumpTo: (messageId: string) => void }) {
  const myId = useChatStore((s) => s.myId)
  const pimon = message.pimon
  if (!pimon) return null
  const asker = message.author.userId === myId ? 'you' : firstName(message.author.name)

  const decide: DecideFn = (id, decision) =>
    decideApproval(id, decision, (approval) => useChatStore.getState().patchMessage(message.conversationId, message.id, (m) => ({ pimon: m.pimon && { ...m.pimon, approval } })))

  return (
    <div className="flex w-full flex-col items-start gap-2" data-pimon-status={pimon.status}>
      <div className={cn('max-w-full min-w-[4.5rem] rounded-2xl rounded-tl-md border border-brand/25 bg-card px-3.5 pt-2 pb-1.5 shadow-[var(--shadow-1)]', pimon.status === 'FAILED' && 'border-edge')}>
        {message.replyTo && !message.replyTo.deleted && (
          <button
            type="button"
            onClick={() => onJumpTo(message.replyTo!.id)}
            className="mb-1.5 flex max-w-full items-center gap-2 rounded-lg border-l-4 border-brand bg-muted py-1 pr-3 pl-2 text-left text-xs text-muted-foreground hover:bg-secondary"
          >
            <CornerUpLeft className="size-3 shrink-0" />
            <span className="shrink-0 font-semibold text-foreground">To {asker}</span>
            <span className="truncate">{message.replyTo.snippet}</span>
          </button>
        )}
        {pimon.status === 'PENDING' ? (
          <p className="flex items-center gap-2 py-1 text-sm text-muted-foreground" role="status">
            <TypingDots /> Pimon is on it…
          </p>
        ) : pimon.sources.length ? (
          <>
            <AnswerText text={message.body} sources={pimon.sources} className="text-sm leading-relaxed" />
            <Sources sources={pimon.sources} />
          </>
        ) : (
          <MessageBody text={message.body} />
        )}
        <time className="mt-0.5 block text-right text-2xs text-muted-foreground tabular-nums" dateTime={message.createdAt} title={fullTimestamp(message.createdAt)}>
          {timeOfDay(message.createdAt)}
        </time>
      </div>
      {pimon.approval && (
        <ApprovalCard approval={pimon.approval} decide={decide} waitingFor={pimon.approval.requesterId === myId ? null : firstName(message.author.name)} className="w-[30rem] max-w-full" />
      )}
    </div>
  )
}
