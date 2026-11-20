import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Check, History, Layers, MessageSquarePlus, MoreHorizontal, Pencil, ShieldCheck, Sparkles, Trash2, UserRoundSearch, Users, X, type LucideIcon } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { usePimonStore } from '@/store/usePimonStore'
import { usePageTitle } from '@/hooks/usePageTitle'
import { apiErrorMessage, cn } from '@/lib/utils'
import type { PimonConversation } from '@/types/pimon'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import ChatMessage, { PimonMark } from '@/components/pimon/ChatMessage'
import Composer from '@/components/pimon/Composer'
import ToolActivity from '@/components/pimon/ToolActivity'
import ApprovalCard from '@/components/pimon/ApprovalCard'
import PimonHistory, { DeleteConversationDialog, conversationTitleOf } from '@/components/pimon/PimonHistory'
import LazyOrb from '@/components/pimon/orb/LazyOrb'
import type { PimonMood } from '@/components/pimon/orb/moods'

// Starters only for what Pimon can really do today (teams and people). Scheduling comes with
// calendar connections (docs/11_ROADMAP.md, phase 2).
const STARTERS: { title: string; prompt: string; icon: LucideIcon; tile: string }[] = [
  { title: 'Your team', prompt: 'Who is on my team?', icon: Users, tile: 'tile-1' },
  { title: 'Your teams', prompt: 'Which teams am I on?', icon: Layers, tile: 'tile-2' },
  { title: 'Team leads', prompt: 'Who leads my teams?', icon: UserRoundSearch, tile: 'tile-3' },
  { title: 'What Pimon can do', prompt: 'What can you do for me today?', icon: Sparkles, tile: 'tile-4' },
]

// Sized by the window's HEIGHT as well as its width: on a short laptop screen the orb shrinks and
// the spacing tightens, so the starters never slide under the composer. (Class names are written
// out in full: Tailwind only sees literal strings.)
function Welcome({ name, mood, onPick }: { name: string; mood: PimonMood; onPick: (prompt: string) => void }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className={cn('mx-auto flex min-h-full max-w-3xl flex-col items-center justify-center px-4 py-6 text-center', '[@media(max-height:760px)]:py-3')}>
        <LazyOrb mood={mood} ring className="aspect-[4/3] h-[clamp(6.5rem,26vh,16rem)] w-auto max-w-full shrink-0" />
        <p className="-mt-1 text-sm font-semibold text-brand-text">Hi {name} 👋</p>
        <h1 className={cn('mt-1 text-3xl md:text-4xl', '[@media(max-height:760px)]:text-2xl [@media(max-height:760px)]:md:text-3xl')}>What can Pimon do for you?</h1>
        <p className={cn('mt-2 max-w-md text-muted-foreground', '[@media(max-height:760px)]:mt-1 [@media(max-height:760px)]:text-sm')}>
          Ask about your teams and colleagues in plain words. Booking meetings with real calendars is coming next.
        </p>
        <div className={cn('mt-7 grid w-full grid-cols-2 gap-3 text-left sm:gap-4', '[@media(max-height:760px)]:mt-4 [@media(max-height:760px)]:gap-3')}>
          {STARTERS.map((s) => (
            <button
              key={s.prompt}
              type="button"
              onClick={() => onPick(s.prompt)}
              className={cn(s.tile, 'bento bento-press flex items-center gap-2.5 p-3 text-left sm:gap-3 sm:p-4', '[@media(max-height:760px)]:py-2.5')}
            >
              <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg border-[1.5px] border-edge bg-card sm:size-10', '[@media(max-height:760px)]:size-8')}>
                <s.icon className="size-5 text-brand-text" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-bold">{s.title}</span>
                <span className="mt-0.5 hidden truncate text-sm text-muted-foreground sm:block">“{s.prompt}”</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

function ConversationTitle({ conversation, onDelete }: { conversation: PimonConversation; onDelete: () => void }) {
  const rename = usePimonStore((s) => s.renameConversation)
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(conversationTitleOf(conversation))

  const save = async (event?: FormEvent) => {
    event?.preventDefault()
    const next = title.trim()
    if (!next || next === conversationTitleOf(conversation)) return setEditing(false)
    try {
      await rename(conversation.id, next)
      setEditing(false)
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Couldn’t rename the conversation.'))
    }
  }

  if (editing) {
    return (
      <form onSubmit={save} className="flex min-w-0 flex-1 items-center gap-1">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setEditing(false)} maxLength={100} autoFocus aria-label="Conversation name" className="h-9 max-w-md" />
        <Button type="submit" size="icon-sm" aria-label="Save name">
          <Check />
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Cancel" onClick={() => setEditing(false)}>
          <X />
        </Button>
      </form>
    )
  }

  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <p className="truncate font-heading text-[15px] font-bold" title={conversationTitleOf(conversation)}>
        {conversationTitleOf(conversation)}
      </p>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Conversation options" />}>
          <MoreHorizontal />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-40">
          <DropdownMenuItem
            onClick={() => {
              setTitle(conversationTitleOf(conversation))
              setEditing(true)
            }}
          >
            <Pencil /> Rename
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={onDelete}>
            <Trash2 /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

export default function Pimon() {
  const { me } = useAuth()
  const { conversations, activeConversationId, messages, streamingText, progressLabel, activity, sending, error, approvals, loadConversations, openConversation, send } = usePimonStore()
  // ?ask=… pre-fills the box (e.g. "Find a time" from a chat) — the person still presses send.
  const [params, setParams] = useSearchParams()
  const [draft, setDraft] = useState(() => (params.get('ask') ?? '').slice(0, 4000))
  const [historyOpen, setHistoryOpen] = useState(false)
  const [confirming, setConfirming] = useState<PimonConversation | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const active = conversations.find((c) => c.id === activeConversationId) ?? null
  usePageTitle(active ? conversationTitleOf(active) : 'Pimon')

  useEffect(() => {
    if (!params.has('ask')) return
    openConversation(null)
    setParams({}, { replace: true })
  }, [params, setParams, openConversation])

  useEffect(() => {
    loadConversations().catch(() => {})
  }, [loadConversations])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length, streamingText, activity.length])

  const mood: PimonMood = !sending ? (draft ? 'listening' : 'idle') : streamingText ? 'drafting' : activity.some((a) => !a.done) ? 'searching' : 'listening'

  const submit = (text = draft) => {
    const message = text.trim()
    if (!message || sending) return
    setDraft('')
    void send(message)
  }

  const empty = messages.length === 0 && !sending

  // Each approval card sits right under Pimon's reply from the turn that proposed it (the first
  // reply saved after it); while that reply is still being written it waits at the bottom.
  const cardsAfter = new Map<string, typeof approvals>()
  const unplaced: typeof approvals = []
  for (const a of approvals) {
    const reply = messages.find((m) => m.role === 'assistant' && new Date(m.created_at).getTime() >= new Date(a.createdAt).getTime())
    if (reply) cardsAfter.set(reply.id, [...(cardsAfter.get(reply.id) ?? []), a])
    else unplaced.push(a)
  }

  return (
    <div className="flex h-full min-h-0">
      <section className="relative flex min-w-0 flex-1 flex-col" aria-label="Conversation with Pimon">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border bg-card px-3 md:px-5">
          {active ? (
            <ConversationTitle key={active.id} conversation={active} onDelete={() => setConfirming(active)} />
          ) : (
            <p className="min-w-0 flex-1 truncate font-heading text-[15px] font-bold">New conversation</p>
          )}
          <span className="hidden items-center gap-2 text-xs font-semibold text-muted-foreground sm:flex" aria-live="polite">
            <PimonMark className={cn('size-4', sending && 'animate-pulse')} />
            {sending ? (progressLabel ?? 'Writing…') : 'Ready'}
          </span>
          {/* History stays out of the way until asked for. */}
          <Button variant="outline" size="sm" onClick={() => setHistoryOpen(true)} aria-label="Conversation history" title="Conversation history">
            <History /> <span className="hidden sm:inline">History</span>
            {conversations.length > 0 && <span className="rounded-full bg-muted px-1.5 text-[11px] font-bold text-muted-foreground tabular-nums">{conversations.length}</span>}
          </Button>
          {active && (
            <Button size="sm" onClick={() => openConversation(null)}>
              <MessageSquarePlus /> <span className="hidden sm:inline">New</span>
            </Button>
          )}
        </header>

        {empty ? (
          <Welcome name={me?.user.firstName ?? 'there'} mood={mood} onPick={(prompt) => submit(prompt)} />
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto max-w-3xl space-y-6 px-4 py-6 md:px-6">
              {messages.map(
                (m) =>
                  m.content && (
                    <div key={m.id} className="space-y-3">
                      <ChatMessage role={m.role} content={m.content} tools={m.role === 'assistant' ? m.tools : undefined} />
                      {cardsAfter.get(m.id)?.map((a) => <ApprovalCard key={a.id} approval={a} />)}
                    </div>
                  ),
              )}
              {sending && !streamingText && (
                <div className="flex gap-3">
                  <PimonMark className="mt-0.5" />
                  <div>{activity.length > 0 ? <ToolActivity items={activity} /> : <p className="animate-pulse text-sm text-muted-foreground">{progressLabel}</p>}</div>
                </div>
              )}
              {streamingText && <ChatMessage role="assistant" content={streamingText} tools={activity} streaming />}
              {unplaced.map((a) => (
                <ApprovalCard key={a.id} approval={a} />
              ))}
              {error && <p className="rounded-lg border-[1.5px] border-destructive/50 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">{error}</p>}
              <div ref={bottomRef} />
            </div>
          </div>
        )}

        <div className="mx-auto w-full max-w-3xl shrink-0 px-4 pb-3 md:px-6">
          <Composer value={draft} onChange={setDraft} onSubmit={() => submit()} disabled={sending} autoFocus placeholder="Ask Pimon anything about your team…" />
          <p className="mt-2 flex items-center justify-center gap-1.5 text-center text-[11px] text-muted-foreground">
            <ShieldCheck className="size-3.5 text-mint" /> Pimon only sees what you can see, and asks before it changes anything.
          </p>
        </div>
      </section>

      <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
        <SheetContent side="right" className="w-[20rem] max-w-[88vw] p-0">
          <SheetTitle className="sr-only">Conversation history</SheetTitle>
          <PimonHistory onNavigate={() => setHistoryOpen(false)} />
        </SheetContent>
      </Sheet>
      <DeleteConversationDialog conversation={confirming} onClose={() => setConfirming(null)} />
    </div>
  )
}
