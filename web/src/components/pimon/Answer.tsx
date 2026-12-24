import { Fragment } from 'react'
import { cn } from '@/lib/utils'
import { documentUrl } from '@/lib/meetingFormat'
import type { AskSource } from '@/types/meeting'

// An answer Pimon found in a meeting (D44, docs/08), with where each fact came from. Used by the
// Ask Pimon panel and by Pimon's replies in chat.

const sourceLabel = (s: AskSource) =>
  s.kind === 'meeting' ? 'Meeting details' : s.kind === 'chat' ? 'Meeting chat' : `${s.fileName ?? 'Document'}${s.page ? ` · p. ${s.page}` : ''}`

/** The answer's text with each [n] shown as a small source marker. */
export function AnswerText({ text, sources, className }: { text: string; sources: AskSource[]; className?: string }) {
  const parts = text.split(/(\[\d{1,3}\])/g)
  return (
    <p className={cn('text-sm break-words whitespace-pre-wrap', className)}>
      {parts.map((part, i) => {
        const n = /^\[(\d{1,3})\]$/.exec(part)?.[1]
        const source = n ? sources.find((s) => s.n === Number(n)) : undefined
        if (!n) return <Fragment key={i}>{part}</Fragment>
        return (
          <sup key={i} className="mx-0.5 rounded bg-brand-soft px-1 text-2xs font-semibold text-brand-text" title={source ? sourceLabel(source) : undefined}>
            {n}
          </sup>
        )
      })}
    </p>
  )
}

export function Sources({ meetingId, sources }: { meetingId?: string; sources: AskSource[] }) {
  if (!sources.length) return null
  return (
    <ul className="mt-2 space-y-1.5 border-t border-border pt-2" aria-label="Sources">
      {sources.map((s) => {
        const from = s.meetingId ?? meetingId
        return (
          <li key={s.n} className="min-w-0 text-xs text-muted-foreground">
            <span className="mr-1 rounded bg-brand-soft px-1 font-semibold text-brand-text">{s.n}</span>
            {s.kind === 'document' && s.documentId && from ? (
              <a className="font-medium text-foreground underline-offset-2 hover:underline" href={documentUrl(from, s.documentId)} download={s.fileName}>
                {sourceLabel(s)}
              </a>
            ) : (
              <span className="font-medium text-foreground">{sourceLabel(s)}</span>
            )}
            <span className="block truncate" title={s.quote}>
              “{s.quote}”
            </span>
          </li>
        )
      })}
    </ul>
  )
}
