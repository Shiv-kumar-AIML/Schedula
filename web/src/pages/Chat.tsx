import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, ExternalLink, MessagesSquare, PanelRight, Sparkles, SquarePen, Upload, UserPlus } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { usePageTitle } from '@/hooks/usePageTitle'
import { cn } from '@/lib/utils'
import { conversationTitle, firstName } from '@/lib/chatFormat'
import { useChatStore } from '@/store/useChatStore'
import type { ChatMessage, ConversationSummary } from '@/types/chat'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import ConversationList from '@/components/chat/ConversationList'
import MessageList from '@/components/chat/MessageList'
import ChatComposer, { type ComposerHandle } from '@/components/chat/ChatComposer'
import DetailsPanel from '@/components/chat/DetailsPanel'
import NewChatDialog from '@/components/chat/NewChatDialog'
import TypingIndicator, { typingSentence, useTypingNames } from '@/components/chat/TypingIndicator'
import { ConversationAvatar } from '@/components/chat/ChatAvatar'

const DETAILS_KEY = 'skedula.chat.details'

const readDetailsPref = () => {
  try {
    return window.localStorage.getItem(DETAILS_KEY) !== 'closed'
  } catch {
    return true
  }
}

function useWideScreen() {
  const query = '(min-width: 1280px)'
  const [wide, setWide] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia(query)
    const onChange = () => setWide(media.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])
  return wide
}

/** What to ask Pimon when you want to meet with the people in this conversation. */
const pimonPrompt = (c: ConversationSummary) =>
  c.kind === 'TEAM'
    ? `Find a time this week for a 30-minute meeting with the ${c.title} team`
    : c.kind === 'DIRECT'
      ? `Find a time this week for a 30-minute meeting with ${c.members[0]?.name ?? 'them'}`
      : `Find a time this week for a 30-minute meeting with ${c.members.map((m) => m.name).join(', ')}`

function Intro({ conversation, onAddPeople }: { conversation: ConversationSummary; onAddPeople: () => void }) {
  const title = conversationTitle(conversation)
  const other = conversation.members[0]
  return (
    <div className="mb-6 pt-8 pb-2">
      <ConversationAvatar conversation={conversation} size="xl" />
      <h2 className="mt-4 font-heading text-2xl font-semibold tracking-tight">
        {conversation.kind === 'TEAM' ? (
          <>
            Welcome to <span className="text-pimon-gradient">#{title}</span>
          </>
        ) : conversation.kind === 'DIRECT' ? (
          title
        ) : (
          <>This is the start of {title}</>
        )}
      </h2>
      <p className="mt-1.5 max-w-lg text-sm text-muted-foreground">
        {conversation.kind === 'TEAM'
          ? `The team’s own channel. Everyone in ${title} is here (${conversation.memberCount} ${conversation.memberCount === 1 ? 'person' : 'people'}), and anyone who joins the team later sees the history too.`
          : conversation.kind === 'DIRECT'
            ? `This is the beginning of your conversation with ${firstName(other?.name ?? title)}. Only the two of you can see it.`
            : 'Only the people in this group can see its messages and files.'}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button nativeButton={false} variant="outline" size="sm" render={<Link to={`/app/pimon?ask=${encodeURIComponent(pimonPrompt(conversation))}`} />}>
          <Sparkles className="text-brand" /> Ask Pimon to find a time
        </Button>
        {conversation.kind === 'TEAM' && conversation.team && (
          <Button nativeButton={false} variant="ghost" size="sm" render={<Link to={`/app/teams/${conversation.team.id}`} />}>
            <ExternalLink /> Team page
          </Button>
        )}
        {conversation.kind === 'GROUP' && (
          <Button variant="ghost" size="sm" onClick={onAddPeople}>
            <UserPlus /> Add people
          </Button>
        )}
      </div>
    </div>
  )
}

function Header({ conversation, onToggleDetails, detailsOpen }: { conversation: ConversationSummary; onToggleDetails: () => void; detailsOpen: boolean }) {
  const members = useChatStore((s) => s.members[conversation.id])
  const online = useChatStore((s) => s.online)
  const typing = useTypingNames(conversation.id)
  const other = conversation.members[0]

  const subtitle = (() => {
    if (conversation.kind === 'DIRECT') {
      if (other?.isActive === false) return 'No longer in this workspace'
      return other && online[other.userId] ? 'Active now' : 'Offline'
    }
    const here = (members ?? []).filter((m) => online[m.userId]).length
    return `${conversation.memberCount} ${conversation.memberCount === 1 ? 'member' : 'members'}${members ? ` · ${here} online` : ''}`
  })()

  return (
    <header className="flex h-16 shrink-0 items-center gap-3 border-b-2 border-border bg-card px-3 md:px-5">
      <Button nativeButton={false} variant="ghost" size="icon" className="md:hidden" render={<Link to="/app/chat" aria-label="Back to chats" />}>
        <ArrowLeft />
      </Button>
      <button type="button" onClick={onToggleDetails} className="flex min-w-0 items-center gap-3 rounded-lg text-left" aria-label="Conversation details">
        <ConversationAvatar conversation={conversation} />
        <span className="min-w-0">
          <span className="block truncate font-heading text-[15px] font-semibold">
            {conversation.kind === 'TEAM' && <span className="text-muted-foreground">#</span>}
            {conversationTitle(conversation)}
          </span>
          <span className={cn('block truncate text-xs', typing.length ? 'text-mint' : 'text-muted-foreground')} aria-live="polite">
            {typing.length ? `${typingSentence(typing)}…` : subtitle}
          </span>
        </span>
      </button>
      <div className="ml-auto flex items-center gap-1.5">
        <Button
          nativeButton={false}
          variant="outline"
          size="sm"
          className="hidden sm:inline-flex"
          render={<Link to={`/app/pimon?ask=${encodeURIComponent(pimonPrompt(conversation))}`} />}
        >
          <Sparkles className="text-brand" /> Find a time
        </Button>
        <Button
          variant="ghost"
          size="icon"
          onClick={onToggleDetails}
          aria-label={detailsOpen ? 'Hide details' : 'Show details'}
          aria-pressed={detailsOpen}
          className={cn(detailsOpen && 'bg-muted text-foreground')}
        >
          <PanelRight />
        </Button>
      </div>
    </header>
  )
}

function EmptyThread({ onNewChat }: { onNewChat: () => void }) {
  return (
    <div className="relative flex flex-1 flex-col items-center justify-center overflow-hidden px-6 text-center">
      <div aria-hidden className="pointer-events-none absolute top-1/3 left-1/2 size-[28rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand/10 blur-[100px]" />
      <div className="tile-1 bento relative flex size-20 items-center justify-center rounded-3xl">
        <MessagesSquare className="size-9 text-brand-text" />
      </div>
      <h2 className="relative mt-6 font-heading text-2xl font-semibold tracking-tight">Your team, in one place</h2>
      <p className="relative mt-2 max-w-sm text-sm text-muted-foreground">
        Every team you’re in has its own channel. Message anyone in the workspace directly, share files, and hand the scheduling to Pimon.
      </p>
      <Button className="relative mt-6" onClick={onNewChat}>
        <SquarePen /> New message
      </Button>
    </div>
  )
}

export default function Chat() {
  const { conversationId } = useParams<{ conversationId: string }>()
  const navigate = useNavigate()
  const { me } = useAuth()
  const conversations = useChatStore((s) => s.conversations)
  const listLoaded = useChatStore((s) => s.listLoaded)
  const thread = useChatStore((s) => (conversationId ? s.threads[conversationId] : undefined))
  const members = useChatStore((s) => (conversationId ? s.members[conversationId] : undefined))
  const myId = useChatStore((s) => s.myId)
  const active = conversations.find((c) => c.id === conversationId) ?? null
  const wide = useWideScreen()

  const [newChatOpen, setNewChatOpen] = useState(false)
  const [addPeopleOpen, setAddPeopleOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(readDetailsPref)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [unreadMark, setUnreadMark] = useState<{ conversationId: string; count: number; firstUnreadId: string | null } | null>(null)
  const composer = useRef<ComposerHandle>(null)
  const dragDepth = useRef(0)

  usePageTitle(active ? conversationTitle(active) : 'Chat')

  // Opening a conversation: remember how much was unread (for the "New" divider), then mark it read.
  useEffect(() => {
    setReplyTo(null)
    setEditingId(null)
    if (!conversationId) {
      useChatStore.getState().setActive(null)
      return
    }
    const summary = useChatStore.getState().conversations.find((c) => c.id === conversationId)
    setUnreadMark({ conversationId, count: summary?.unreadCount ?? 0, firstUnreadId: null })
    useChatStore.getState().setActive(conversationId)
    const { loadMessages, loadMembers } = useChatStore.getState()
    void loadMessages(conversationId).catch(() => {})
    void loadMembers(conversationId).catch(() => {})
    return () => useChatStore.getState().setActive(null)
  }, [conversationId])

  // The list may load after the page: once the conversation is known, take its unread count.
  useEffect(() => {
    if (active && unreadMark?.conversationId === active.id && unreadMark.count === 0 && active.unreadCount > 0) {
      setUnreadMark({ conversationId: active.id, count: active.unreadCount, firstUnreadId: null })
      useChatStore.getState().markRead(active.id)
    }
  }, [active, unreadMark])

  // Once messages are here, find where the unread ones begin (counting others' messages from the end).
  useEffect(() => {
    if (!thread?.loaded || !unreadMark || unreadMark.conversationId !== conversationId || unreadMark.firstUnreadId || !unreadMark.count) return
    let remaining = unreadMark.count
    let first: string | null = null
    for (let i = thread.messages.length - 1; i >= 0 && remaining > 0; i--) {
      const m = thread.messages[i]!
      if (m.author.userId !== myId && !m.deleted) {
        remaining -= 1
        first = m.id
      }
    }
    setUnreadMark((mark) => (mark ? { ...mark, firstUnreadId: first } : mark))
  }, [thread?.loaded, thread?.messages, unreadMark, conversationId, myId])

  // Coming back to the tab while a conversation is open counts as reading it.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && conversationId) useChatStore.getState().markRead(conversationId)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [conversationId])

  const toggleDetails = useCallback(() => {
    if (!wide) return setSheetOpen((open) => !open)
    setDetailsOpen((open) => {
      try {
        window.localStorage.setItem(DETAILS_KEY, open ? 'closed' : 'open')
      } catch {
        // Not saved — the panel still toggles for this visit.
      }
      return !open
    })
  }, [wide])

  const onEditLast = useCallback(() => {
    const mine = [...(useChatStore.getState().threads[conversationId ?? '']?.messages ?? [])]
      .reverse()
      .find((m) => m.author.userId === myId && !m.deleted && !m.status && m.body)
    if (mine) setEditingId(mine.id)
  }, [conversationId, myId])

  const onEdit = useCallback((message: ChatMessage | null) => {
    setEditingId(message?.id ?? null)
    if (!message) requestAnimationFrame(() => composer.current?.focus())
  }, [])
  const onReply = useCallback((message: ChatMessage) => setReplyTo(message), [])

  const hasFiles = (event: DragEvent) => [...event.dataTransfer.types].includes('Files')
  const dropHandlers = active
    ? {
        onDragEnter: (event: DragEvent) => {
          if (!hasFiles(event)) return
          event.preventDefault()
          dragDepth.current += 1
          setDragging(true)
        },
        onDragOver: (event: DragEvent) => hasFiles(event) && event.preventDefault(),
        onDragLeave: () => {
          dragDepth.current = Math.max(0, dragDepth.current - 1)
          if (!dragDepth.current) setDragging(false)
        },
        onDrop: (event: DragEvent) => {
          if (!hasFiles(event)) return
          event.preventDefault()
          dragDepth.current = 0
          setDragging(false)
          composer.current?.addFiles([...event.dataTransfer.files])
        },
      }
    : {}

  const canModerate = me?.role === 'OWNER' || me?.role === 'ADMIN'
  const missing = !!conversationId && listLoaded && !active
  const intro = useMemo(() => (active ? <Intro conversation={active} onAddPeople={() => setAddPeopleOpen(true)} /> : null), [active])
  const placeholder = active
    ? active.kind === 'TEAM'
      ? `Message #${conversationTitle(active)}`
      : `Message ${active.kind === 'DIRECT' ? firstName(conversationTitle(active)) : conversationTitle(active)}`
    : ''

  return (
    <div className="flex h-full min-h-0">
      <aside className={cn('w-full shrink-0 border-r-2 border-sidebar-border bg-sidebar md:w-80 lg:w-[22rem]', conversationId ? 'hidden md:block' : 'block')}>
        <ConversationList activeId={conversationId ?? null} onNewChat={() => setNewChatOpen(true)} />
      </aside>

      <section
        className={cn('relative min-w-0 flex-1 flex-col', conversationId ? 'flex' : 'hidden md:flex')}
        aria-label={active ? `Conversation: ${conversationTitle(active)}` : 'Conversation'}
        {...dropHandlers}
      >
        {/* Faint ambient light, the same language as the rest of the app. */}
        <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute -top-40 right-[-10%] size-[30rem] rounded-full bg-sky/[0.06] blur-[120px]" />
          <div className="absolute bottom-0 left-[10%] size-[24rem] rounded-full bg-brand/[0.05] blur-[120px]" />
        </div>

        {active ? (
          <>
            <Header conversation={active} onToggleDetails={toggleDetails} detailsOpen={wide ? detailsOpen : sheetOpen} />
            <MessageList
              conversation={active}
              members={members}
              firstUnreadId={unreadMark?.conversationId === active.id ? unreadMark.firstUnreadId : null}
              canModerate={canModerate}
              editingId={editingId}
              onEdit={onEdit}
              onReply={onReply}
              intro={intro}
            />
            <div className="relative">
              <div className="mx-auto max-w-4xl px-5 md:px-7">
                <TypingIndicator conversationId={active.id} />
              </div>
              <ChatComposer
                handle={composer}
                conversation={active}
                placeholder={placeholder}
                replyTo={replyTo}
                onCancelReply={() => setReplyTo(null)}
                onEditLast={onEditLast}
              />
            </div>

            {dragging && (
              <div className="pointer-events-none absolute inset-3 z-20 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-brand/70 bg-scrim/80 backdrop-blur-sm">
                <Upload className="size-8 text-brand" />
                <p className="mt-3 font-heading text-lg font-semibold">Drop to share in {conversationTitle(active)}</p>
                <p className="mt-1 text-sm text-muted-foreground">Images, PDFs, Office files, ZIP or text · up to 25 MB each</p>
              </div>
            )}
          </>
        ) : missing ? (
          <div className="relative flex flex-1 flex-col items-center justify-center px-6 text-center">
            <h2 className="font-heading text-xl font-semibold">This conversation isn’t available</h2>
            <p className="mt-2 max-w-sm text-sm text-muted-foreground">It may have been a team or group you’re no longer in.</p>
            <Button className="mt-5" variant="outline" onClick={() => navigate('/app/chat')}>
              Back to chats
            </Button>
          </div>
        ) : conversationId ? (
          <div className="flex-1" />
        ) : (
          <EmptyThread onNewChat={() => setNewChatOpen(true)} />
        )}
      </section>

      {active && wide && detailsOpen && (
        <aside className="w-80 shrink-0 border-l-2 border-sidebar-border bg-sidebar">
          <DetailsPanel conversation={active} />
        </aside>
      )}
      {active && !wide && (
        <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
          <SheetContent side="right" className="w-[22rem] max-w-[92vw] p-0">
            <SheetTitle className="sr-only">Conversation details</SheetTitle>
            <DetailsPanel conversation={active} />
          </SheetContent>
        </Sheet>
      )}

      <NewChatDialog open={newChatOpen} onOpenChange={setNewChatOpen} />
      {active?.kind === 'GROUP' && (
        <NewChatDialog open={addPeopleOpen} onOpenChange={setAddPeopleOpen} addTo={active} exclude={(members ?? []).map((m) => m.userId)} />
      )}
    </div>
  )
}
