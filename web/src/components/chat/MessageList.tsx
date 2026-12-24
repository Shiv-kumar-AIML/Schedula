import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { dayLabel, firstName, isFromMe, isSameDay } from '@/lib/chatFormat'
import { useChatStore } from '@/store/useChatStore'
import type { ChatMessage, ConversationMember, ConversationSummary } from '@/types/chat'
import { Skeleton } from '@/components/ui/skeleton'
import MessageItem from './MessageItem'

const GROUP_WINDOW_MS = 5 * 60 * 1000
const NEAR_BOTTOM_PX = 140

const continues = (prev: ChatMessage | undefined, message: ChatMessage) =>
  !!prev &&
  // Pimon's replies and call cards stand on their own, never folded into a person's run.
  prev.kind === 'TEXT' &&
  message.kind === 'TEXT' &&
  prev.author.userId === message.author.userId &&
  !message.replyTo &&
  isSameDay(prev.createdAt, message.createdAt) &&
  new Date(message.createdAt).getTime() - new Date(prev.createdAt).getTime() < GROUP_WINDOW_MS

function DaySeparator({ iso }: { iso: string }) {
  return (
    <div className="sticky top-2 z-[5] my-4 flex justify-center" role="separator">
      <span className="rounded-full border border-edge bg-card px-3 py-0.5 text-xs font-bold text-muted-foreground shadow-[var(--shadow-1)]">
        {dayLabel(iso)}
      </span>
    </div>
  )
}

function NewMessagesDivider() {
  return (
    <div className="relative my-3 flex items-center" role="separator" aria-label="New messages">
      <span className="h-px flex-1 bg-gradient-to-r from-transparent via-brand/70 to-brand" />
      <span className="ml-2 rounded-full bg-brand px-2 py-0.5 text-2xs font-semibold text-primary-foreground">New</span>
    </div>
  )
}

function LoadingSkeleton() {
  return (
    <div className="space-y-6 p-6">
      {[0.6, 0.85, 0.4, 0.7].map((w, i) => (
        <div key={i} className="flex gap-3">
          <Skeleton className="size-9 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-4" style={{ width: `${w * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  )
}

interface Props {
  conversation: ConversationSummary
  members: ConversationMember[] | undefined
  // The first message that was unread when the conversation was opened (fixed until reopened).
  firstUnreadId: string | null
  canModerate: boolean
  editingId: string | null
  onEdit: (message: ChatMessage | null) => void
  onReply: (message: ChatMessage) => void
  intro: ReactNode
}

export default function MessageList({ conversation, members, firstUnreadId, canModerate, editingId, onEdit, onReply, intro }: Props) {
  const thread = useChatStore((s) => s.threads[conversation.id])
  const myId = useChatStore((s) => s.myId)
  const loadOlder = useChatStore((s) => s.loadOlder)
  const scroller = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const lastTop = useRef(0)
  const [showJump, setShowJump] = useState(false)
  const [newBelow, setNewBelow] = useState(0)
  const [highlightId, setHighlightId] = useState<string | null>(null)
  const messages = useMemo(() => thread?.messages ?? [], [thread?.messages])

  const nameById = useMemo(() => new Map((members ?? []).map((m) => [m.userId, m.name])), [members])
  const nameOf = useCallback((id: string) => nameById.get(id) ?? messages.find((m) => m.author.userId === id)?.author.name ?? 'Someone', [nameById, messages])

  const scrollToBottom = useCallback((smooth: boolean) => {
    const el = scroller.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
    setNewBelow(0)
  }, [])

  // First paint of a conversation: land on the "New" divider if there is one, else the end.
  const landed = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (!thread?.loaded || landed.current === conversation.id) return
    landed.current = conversation.id
    const divider = firstUnreadId ? document.getElementById(`message-${firstUnreadId}`) : null
    if (divider && scroller.current) {
      atBottom.current = false // unless it's near the end: the scroll event says so
      scroller.current.scrollTop = Math.max(0, divider.offsetTop - 120)
    } else scrollToBottom(false)
  }, [thread?.loaded, conversation.id, firstUnreadId, scrollToBottom])

  // Older history prepended → keep what you were reading in place.
  const firstId = messages[0]?.id
  const lastId = messages.at(-1)?.id
  const prevHeight = useRef(0)
  const prevFirst = useRef<string | undefined>(undefined)
  const prevLast = useRef<string | undefined>(undefined)
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    if (prevFirst.current && firstId !== prevFirst.current && lastId === prevLast.current) {
      el.scrollTop += el.scrollHeight - prevHeight.current
    } else if (lastId !== prevLast.current && prevLast.current) {
      // Something new at the bottom: follow it if you were there or it's yours.
      const last = messages.at(-1)
      if (atBottom.current || (last && isFromMe(last, myId))) scrollToBottom(true)
      else setNewBelow((n) => n + 1)
    }
    prevHeight.current = el.scrollHeight
    prevFirst.current = firstId
    prevLast.current = lastId
  }, [firstId, lastId, messages, myId, scrollToBottom])

  // Images load after layout, and Pimon's answer grows in place: stay pinned to the bottom.
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const observer = new ResizeObserver(() => {
      if (atBottom.current) el.scrollTop = el.scrollHeight
      prevHeight.current = el.scrollHeight
    })
    if (el.firstElementChild) observer.observe(el.firstElementChild)
    return () => observer.disconnect()
  }, [conversation.id, thread?.loaded])

  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight
    // Only scrolling up lets go of the bottom: on the way down (a smooth scroll) we're still following.
    if (distance < NEAR_BOTTOM_PX) atBottom.current = true
    else if (el.scrollTop < lastTop.current) atBottom.current = false
    lastTop.current = el.scrollTop
    setShowJump(distance > 600)
    if (atBottom.current) setNewBelow(0)
    if (el.scrollTop < 240 && thread?.hasMore && !thread.loading) void loadOlder(conversation.id)
  }

  const jumpTo = useCallback(
    async (messageId: string) => {
      for (let i = 0; i < 6 && !document.getElementById(`message-${messageId}`); i++) {
        if (!useChatStore.getState().threads[conversation.id]?.hasMore) break
        await useChatStore.getState().loadOlder(conversation.id)
      }
      const el = document.getElementById(`message-${messageId}`)
      if (!el) return
      atBottom.current = false
      el.scrollIntoView({ block: 'center', behavior: 'smooth' })
      setHighlightId(messageId)
      window.setTimeout(() => setHighlightId((id) => (id === messageId ? null : id)), 1600)
    },
    [conversation.id],
  )

  // "Seen" under your latest message, when it's the last thing in the conversation.
  const seenLabel = useMemo(() => {
    const last = messages.at(-1)
    if (!last || !isFromMe(last, myId) || last.status || !members) return null
    const readers = members.filter((m) => m.userId !== myId && m.lastReadAt && m.lastReadAt >= last.createdAt)
    if (!readers.length) return null
    if (conversation.kind === 'DIRECT') return 'Seen'
    return readers.length <= 3 ? `Seen by ${readers.map((r) => firstName(r.name)).join(', ')}` : `Seen by ${readers.length}`
  }, [messages, members, myId, conversation.kind])

  if (!thread?.loaded) return <div className="flex-1 overflow-hidden">{LoadingSkeleton()}</div>

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={scroller} onScroll={onScroll} className="h-full overflow-y-auto overscroll-contain" aria-label="Messages" role="log">
        <div className="mx-auto max-w-4xl px-4 pt-4 pb-3 md:px-6">
          {thread.hasMore ? (
            <div className="flex h-10 items-center justify-center text-muted-foreground">{thread.loading && <Loader2 className="size-4 animate-spin" />}</div>
          ) : (
            intro
          )}
          {messages.map((message, i) => {
            const prev = messages[i - 1]
            const newDay = !prev || !isSameDay(prev.createdAt, message.createdAt)
            const unreadStart = message.id === firstUnreadId
            return (
              <Fragment key={message.clientId ?? message.id}>
                {newDay && <DaySeparator iso={message.createdAt} />}
                {unreadStart && <NewMessagesDivider />}
                <MessageItem
                  message={message}
                  continued={!newDay && !unreadStart && continues(prev, message)}
                  mine={isFromMe(message, myId)}
                  showNames={conversation.kind !== 'DIRECT'}
                  canModerate={canModerate}
                  editing={editingId === message.id}
                  highlighted={highlightId === message.id}
                  nameOf={nameOf}
                  seenLabel={i === messages.length - 1 ? seenLabel : null}
                  onReply={onReply}
                  onEdit={onEdit}
                  onJumpTo={jumpTo}
                />
              </Fragment>
            )
          })}
        </div>
      </div>

      {(newBelow > 0 || showJump) && (
        <button
          type="button"
          onClick={() => scrollToBottom(true)}
          className={cn(
            'absolute bottom-3 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-edge px-3.5 py-1.5 text-xs font-bold shadow-[var(--shadow-1)]',
            newBelow > 0 ? 'bg-brand text-primary-foreground' : 'bg-card text-foreground hover:bg-muted',
          )}
        >
          <ArrowDown className="size-3.5" />
          {newBelow > 0 ? `${newBelow} new ${newBelow === 1 ? 'message' : 'messages'}` : 'Jump to latest'}
        </button>
      )}
    </div>
  )
}
