import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Search, SquarePen, Users } from 'lucide-react'
import { cn } from '@/lib/utils'
import { conversationTitle, firstName, listTime } from '@/lib/chatFormat'
import { useChatStore } from '@/store/useChatStore'
import type { ConversationSummary } from '@/types/chat'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { ConversationAvatar } from './ChatAvatar'
import { TypingDots, typingSentence, useTypingNames } from './TypingIndicator'

type Filter = 'all' | 'unread' | 'teams' | 'people'

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'teams', label: 'Teams' },
  { id: 'people', label: 'People' },
]

function Row({ conversation, active }: { conversation: ConversationSummary; active: boolean }) {
  const myId = useChatStore((s) => s.myId)
  const typing = useTypingNames(conversation.id)
  const unread = conversation.unreadCount > 0
  const title = conversationTitle(conversation)
  const author = conversation.lastMessageAuthor
  const who = !author ? '' : author.userId === myId ? 'You: ' : conversation.kind === 'DIRECT' ? '' : `${firstName(author.name)}: `
  const inactive = conversation.kind === 'DIRECT' && conversation.members[0]?.isActive === false

  return (
    <Link
      to={`/app/chat/${conversation.id}`}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'group relative flex items-center gap-3 rounded-xl border-2 px-2.5 py-2 transition-colors',
        active ? 'border-edge bg-sidebar-accent shadow-[0_2px_0_var(--pop)]' : 'border-transparent hover:bg-muted/70',
      )}
    >
      <ConversationAvatar conversation={conversation} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className={cn('min-w-0 flex-1 truncate text-sm', unread ? 'font-semibold text-foreground' : 'font-medium text-foreground/90', inactive && 'text-muted-foreground line-through')}>
            {title}
          </span>
          {conversation.lastMessageAt && (
            <span className={cn('shrink-0 text-[11px] tabular-nums', unread ? 'font-bold text-brand-text' : 'text-muted-foreground')}>{listTime(conversation.lastMessageAt)}</span>
          )}
        </span>
        <span className="mt-0.5 flex items-center gap-2">
          {typing.length ? (
            <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-xs text-mint">
              <TypingDots className="shrink-0" /> {typingSentence(typing)}
            </span>
          ) : (
            <span className={cn('min-w-0 flex-1 truncate text-xs', unread ? 'text-foreground/80' : 'text-muted-foreground')}>
              {conversation.lastMessagePreview ? `${who}${conversation.lastMessagePreview}` : conversation.kind === 'TEAM' ? `${conversation.memberCount} members · say hello` : 'No messages yet'}
            </span>
          )}
          {unread && (
            <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-brand px-1.5 text-[11px] font-bold text-primary-foreground tabular-nums">
              {conversation.unreadCount > 99 ? '99+' : conversation.unreadCount}
            </span>
          )}
        </span>
      </span>
    </Link>
  )
}

function Section({ title, items, activeId }: { title: string; items: ConversationSummary[]; activeId: string | null }) {
  if (!items.length) return null
  return (
    <div className="mb-3">
      <p className="px-3 pt-2 pb-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground/80 uppercase">{title}</p>
      <div className="space-y-0.5">
        {items.map((c) => (
          <Row key={c.id} conversation={c} active={c.id === activeId} />
        ))}
      </div>
    </div>
  )
}

export default function ConversationList({ activeId, onNewChat }: { activeId: string | null; onNewChat: () => void }) {
  const conversations = useChatStore((s) => s.conversations)
  const loaded = useChatStore((s) => s.listLoaded)
  const connected = useChatStore((s) => s.connected)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return conversations.filter((c) => {
      if (filter === 'unread' && !c.unreadCount) return false
      if (filter === 'teams' && c.kind !== 'TEAM') return false
      if (filter === 'people' && c.kind === 'TEAM') return false
      if (!q) return true
      return conversationTitle(c).toLowerCase().includes(q) || c.members.some((m) => m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q))
    })
  }, [conversations, query, filter])

  const teams = visible.filter((c) => c.kind === 'TEAM')
  const people = visible.filter((c) => c.kind !== 'TEAM')
  const unreadTotal = conversations.reduce((n, c) => n + (c.unreadCount ? 1 : 0), 0)

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 px-4 pt-5 pb-3">
        <h1 className="flex-1 font-heading text-xl font-semibold tracking-tight">Chat</h1>
        <span
          className={cn('size-2 rounded-full', connected ? 'bg-mint ring-2 ring-mint/25' : 'bg-muted-foreground/40')}
          title={connected ? 'Live' : 'Reconnecting…'}
          aria-label={connected ? 'Connected' : 'Reconnecting'}
        />
        <Button size="icon" variant="outline" onClick={onNewChat} aria-label="New message" title="New message">
          <SquarePen />
        </Button>
      </div>

      <div className="px-4">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search chats and people" aria-label="Search chats" className="h-9 rounded-lg pl-9" />
        </div>
        <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label="Filter chats">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={cn(
                'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors',
                filter === f.id ? 'border-edge bg-brand text-primary-foreground shadow-[0_2px_0_var(--pop)]' : 'border-border text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              {f.label}
              {f.id === 'unread' && unreadTotal > 0 && <span className="rounded-full bg-brand px-1.5 text-[10px] font-bold text-primary-foreground">{unreadTotal}</span>}
            </button>
          ))}
        </div>
      </div>

      <nav className="mt-2 min-h-0 flex-1 overflow-y-auto px-2 pb-4" aria-label="Conversations">
        {!loaded ? (
          <div className="space-y-2 p-2">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="flex items-center gap-3 p-1">
                <Skeleton className="size-9 rounded-lg" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-3.5 w-2/3" />
                  <Skeleton className="h-3 w-full" />
                </div>
              </div>
            ))}
          </div>
        ) : conversations.length === 0 ? (
          <div className="tile-1 bento mx-2 mt-6 p-5 text-center">
            <Users className="mx-auto size-6 text-brand" />
            <p className="mt-2 text-sm font-medium">No conversations yet</p>
            <p className="mt-1 text-xs text-muted-foreground">Join a team to get its channel, or message a colleague directly.</p>
            <div className="mt-4 flex flex-col gap-2">
              <Button size="sm" onClick={onNewChat}>
                <SquarePen /> New message
              </Button>
              <Button nativeButton={false} size="sm" variant="outline" render={<Link to="/app/teams" />}>
                Browse teams
              </Button>
            </div>
          </div>
        ) : visible.length === 0 ? (
          <p className="px-3 py-8 text-center text-sm text-muted-foreground">{query ? 'Nothing matches that.' : filter === 'unread' ? 'You’re all caught up.' : 'Nothing here yet.'}</p>
        ) : (
          <>
            <Section title="Team channels" items={teams} activeId={activeId} />
            <Section title="Direct messages" items={people} activeId={activeId} />
          </>
        )}
      </nav>
    </div>
  )
}
