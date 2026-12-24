import { useCallback, useEffect, useRef, useState } from 'react'
import { Lock, RotateCcw, SendHorizontal, Users } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { useAuth } from '@/contexts/AuthContext'
import { apiErrorMessage, cn } from '@/lib/utils'
import { MEETING_ASK_EVENT, type MeetingAsk } from '@/types/meeting'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { AnswerText, Sources } from '@/components/pimon/Answer'
import LazyOrb from '@/components/pimon/orb/LazyOrb'

// "Ask Pimon" in a meeting (D44, docs/08): Pimon answers from the meeting's documents, agenda,
// details and recent chat, and shows where each fact came from. Private by default (only you
// see it); "Share with everyone" puts the question and answer in front of the whole meeting.

export default function AskPimon({ meetingId, className, compact }: { meetingId: string; className?: string; compact?: boolean }) {
  const { me } = useAuth()
  const myId = me?.user.id
  const [asks, setAsks] = useState<MeetingAsk[] | null>(null)
  const [question, setQuestion] = useState('')
  const [shared, setShared] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const path = `/meetings/${encodeURIComponent(meetingId)}/asks`

  const upsert = useCallback((ask: MeetingAsk) => setAsks((list) => (list?.some((a) => a.id === ask.id) ? list.map((a) => (a.id === ask.id ? ask : a)) : [...(list ?? []), ask])), [])

  useEffect(() => {
    api
      .get<{ asks: MeetingAsk[] }>(path)
      .then(({ data }) => setAsks(data.asks))
      .catch(() => setAsks([]))
    const onAsk = (e: Event) => {
      const p = (e as CustomEvent<{ meetingId: string; ask: MeetingAsk }>).detail
      if (p?.meetingId === meetingId) upsert(p.ask)
    }
    window.addEventListener(MEETING_ASK_EVENT, onAsk)
    return () => window.removeEventListener(MEETING_ASK_EVENT, onAsk)
  }, [path, meetingId, upsert])

  // Keep the newest at the bottom in view.
  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [asks])

  const pending = asks?.some((a) => a.status === 'PENDING' && a.asker.userId === myId)

  // Fallback while one of mine is pending, if the push never comes (socket down).
  useEffect(() => {
    if (!pending) return
    const t = window.setInterval(() => {
      void api
        .get<{ asks: MeetingAsk[] }>(path)
        .then(({ data }) => setAsks(data.asks))
        .catch(() => {})
    }, 6000)
    return () => window.clearInterval(t)
  }, [pending, path])

  const ask = async (text: string, share: boolean) => {
    const q = text.trim()
    if (!q) return setError('Ask Pimon something')
    if (q.length > 500) return setError('Keep the question under 500 characters')
    setSending(true)
    try {
      const { data } = await api.post<{ ask: MeetingAsk; duplicate: boolean }>(path, { question: q, shared: share })
      upsert(data.ask)
      if (data.duplicate) toast(`${data.ask.asker.name} just asked that — the answer is below.`)
      setQuestion('')
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not ask Pimon.'))
    } finally {
      setSending(false)
    }
  }

  return (
    <div className={cn('flex min-h-0 flex-col', className)}>
      <div ref={listRef} className={cn('min-h-0 flex-1 space-y-3 overflow-y-auto', compact ? 'p-3' : 'max-h-[28rem] pb-3')} aria-live="polite">
        {asks === null ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : asks.length === 0 ? (
          <div className="flex items-center gap-3 py-1">
            <LazyOrb still className="size-12 shrink-0" />
            <p className="text-sm text-muted-foreground">Ask about this meeting’s documents, agenda or chat. Only you see your question, unless you share it.</p>
          </div>
        ) : (
          asks.map((a) => {
            const mine = a.asker.userId === myId
            return (
              <article key={a.id} className="space-y-1.5" data-ask-status={a.status}>
                <div className={cn('flex', mine ? 'justify-end' : 'justify-start')}>
                  <div className={cn('max-w-[85%] rounded-2xl px-3 py-2 text-sm', mine ? 'bg-brand text-white' : 'bg-muted')}>
                    <p className={cn('mb-0.5 flex items-center gap-1 text-2xs', mine ? 'text-white/75' : 'text-muted-foreground')}>
                      {a.shared ? <Users className="size-3" aria-hidden /> : <Lock className="size-3" aria-hidden />}
                      {mine ? 'You' : a.asker.name} · {a.shared ? 'Shared with everyone' : 'Only you'}
                    </p>
                    <p className="whitespace-pre-wrap">{a.question}</p>
                  </div>
                </div>
                <div className="flex gap-2">
                  <LazyOrb still className="size-8 shrink-0" />
                  <div className="panel min-w-0 flex-1 rounded-2xl px-3 py-2">
                    {a.status === 'PENDING' ? (
                      <p className="text-sm text-muted-foreground">Pimon is reading the meeting’s documents…</p>
                    ) : a.status === 'FAILED' ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="flex-1 text-sm text-destructive">{a.answer}</p>
                        {mine && (
                          <Button size="sm" variant="ghost" disabled={sending || pending} onClick={() => void ask(a.question, a.shared)}>
                            <RotateCcw /> Retry
                          </Button>
                        )}
                      </div>
                    ) : (
                      <>
                        <AnswerText text={a.answer ?? ''} sources={a.sources} />
                        <Sources meetingId={meetingId} sources={a.sources} />
                      </>
                    )}
                  </div>
                </div>
              </article>
            )
          })
        )}
      </div>

      <form
        className={cn('space-y-2 border-t border-border pt-3', compact && 'p-3')}
        onSubmit={(e) => {
          e.preventDefault()
          void ask(question, shared)
        }}
      >
        <label htmlFor={`pimon-question-${meetingId}`} className="sr-only">
          Ask Pimon
        </label>
        <Textarea
          id={`pimon-question-${meetingId}`}
          data-testid="pimon-question"
          rows={2}
          value={question}
          maxLength={500}
          placeholder="Type your question…"
          aria-invalid={!!error}
          onChange={(e) => (setQuestion(e.target.value), setError(null))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void ask(question, shared)
            }
          }}
        />
        {error && <p className="text-xs text-destructive">{error}</p>}
        <div className="flex items-center gap-2">
          <label className="flex flex-1 items-center gap-2 text-xs text-muted-foreground">
            <Switch id={`pimon-share-${meetingId}`} checked={shared} onCheckedChange={(v) => setShared(v)} />
            Share with everyone
          </label>
          <Button type="submit" size="sm" disabled={sending || !!pending}>
            <SendHorizontal /> Ask
          </Button>
        </div>
      </form>
    </div>
  )
}
