import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { MessageSquarePlus } from 'lucide-react'
import { usePimonStore } from '@/store/usePimonStore'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import ChatMessage, { PimonMark } from '@/components/pimon/ChatMessage'
import Composer from '@/components/pimon/Composer'
import ToolActivity from '@/components/pimon/ToolActivity'
import LazyOrb from '@/components/pimon/orb/LazyOrb'
import { PIMON_SUGGESTIONS } from '@/lib/pimon'
import { usePageTitle } from '@/hooks/usePageTitle'
import type { PimonMood } from '@/components/pimon/orb/moods'


export default function Pimon() {
  const {
    conversations,
    activeConversationId,
    messages,
    streamingText,
    progressLabel,
    activity,
    sending,
    error,
    loadConversations,
    openConversation,
    send,
  } = usePimonStore()
  // ?ask=… pre-fills the box (e.g. "Find a time" from a chat) — the person still presses send.
  const [params, setParams] = useSearchParams()
  usePageTitle('Pimon')
  const [draft, setDraft] = useState(() => (params.get('ask') ?? '').slice(0, 4000))
  const bottomRef = useRef<HTMLDivElement>(null)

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

  const mood: PimonMood = !sending
    ? 'idle'
    : streamingText
      ? 'drafting'
      : activity.some((a) => !a.done)
        ? 'searching'
        : 'listening'

  const submit = (text = draft) => {
    const message = text.trim()
    if (!message || sending) return
    setDraft('')
    void send(message)
  }

  const empty = messages.length === 0 && !sending

  return (
    <div className="mx-auto flex h-[calc(100dvh-8rem)] max-w-6xl gap-6">
      <aside className="hidden w-60 shrink-0 flex-col lg:flex">
        <Button variant="outline" size="lg" className="mb-3 justify-start" onClick={() => openConversation(null)}>
          <MessageSquarePlus /> New conversation
        </Button>
        <div className="flex-1 space-y-0.5 overflow-y-auto">
          {conversations.map((c) => (
            <button
              key={c.id}
              onClick={() => openConversation(c.id)}
              className={cn(
                'w-full truncate rounded-[10px] border-2 border-transparent px-3 py-2 text-left text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground',
                c.id === activeConversationId && 'border-edge bg-sidebar-accent font-semibold text-sidebar-accent-foreground shadow-[2px_2px_0_var(--pop)]',
              )}
            >
              {c.title || 'Untitled'}
            </button>
          ))}
        </div>
      </aside>

      <section className="bento relative flex min-w-0 flex-1 flex-col overflow-hidden bg-card">
        {empty ? (
          <div className="flex flex-1 flex-col items-center justify-center px-4 text-center">
            <LazyOrb mood={draft ? 'listening' : 'idle'} className="aspect-square w-48 sm:w-56" />
            <h1 className="mt-2 text-3xl">What should Pimon do?</h1>
            <p className="mt-2 max-w-sm text-sm text-muted-foreground">Pimon only sees what you can see, and asks before it changes anything.</p>
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              {PIMON_SUGGESTIONS.map((s) => (
                <Button key={s} variant="outline" onClick={() => submit(s)}>
                  {s}
                </Button>
              ))}
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-3 border-b-2 border-border px-4 py-2.5">
              <LazyOrb mood={mood} className="size-9" />
              <div className="min-w-0">
                <p className="text-sm font-medium">Pimon</p>
                <p className="truncate text-xs text-muted-foreground" aria-live="polite">
                  {sending ? (progressLabel ?? 'Writing…') : 'Ready'}
                </p>
              </div>
            </div>
            <div className="flex-1 space-y-6 overflow-y-auto p-4 md:p-6">
              {messages.map(
                (m) => m.content && <ChatMessage key={m.id} role={m.role} content={m.content} tools={m.role === 'assistant' ? m.tools : undefined} />,
              )}
              {sending && !streamingText && (
                <div className="flex gap-3">
                  <PimonMark className="mt-0.5" />
                  <div>
                    {activity.length > 0 ? <ToolActivity items={activity} /> : <p className="animate-pulse text-sm text-muted-foreground">{progressLabel}</p>}
                  </div>
                </div>
              )}
              {streamingText && <ChatMessage role="assistant" content={streamingText} tools={activity} streaming />}
              {error && <p className="text-sm text-destructive">{error}</p>}
              <div ref={bottomRef} />
            </div>
          </>
        )}

        <Composer value={draft} onChange={setDraft} onSubmit={() => submit()} disabled={sending} autoFocus className="p-3" />
      </section>
    </div>
  )
}
