import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarCheck, CalendarClock, Check, Clock, Info, X } from 'lucide-react'
import { toast } from 'sonner'
import { apiErrorMessage, cn } from '@/lib/utils'
import { usePimonStore } from '@/store/usePimonStore'
import type { PimonApproval } from '@/types/pimon'
import { Button } from '@/components/ui/button'

// The moment Pimon stops and asks (docs/06 "Approval flow"). What it says comes from the API's
// code, not the model; Confirm runs it once, from the person's own session. After that the card
// shows what really happened.

const minutesLeft = (iso: string) => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 60_000))

export default function ApprovalCard({ approval }: { approval: PimonApproval }) {
  const decide = usePimonStore((s) => s.decide)
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null)
  const [when, ...rest] = approval.details
  const pending = approval.status === 'PENDING' && minutesLeft(approval.expiresAt) > 0
  const status = approval.status === 'PENDING' && !pending ? 'EXPIRED' : approval.status

  const act = async (decision: 'approve' | 'reject') => {
    setBusy(decision)
    try {
      await decide(approval.id, decision)
    } catch (err) {
      toast.error(apiErrorMessage(err, decision === 'approve' ? 'Couldn’t do it. Nothing was changed.' : 'Couldn’t cancel it.'))
    } finally {
      setBusy(null)
    }
  }

  return (
    <section aria-label="Pimon needs your OK" className={cn('bento p-4 sm:ml-11', status === 'PENDING' ? 'tile-1' : 'bg-card')}>
      <p className="flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-muted-foreground uppercase">
        <CalendarClock className="size-3.5" /> {status === 'PENDING' ? 'Needs your OK' : 'Pimon asked'}
      </p>
      <p className="mt-1 font-heading text-base leading-snug font-bold">{approval.summary}</p>
      <ul className="mt-2.5 space-y-1 text-sm">
        {when && (
          <li className="flex items-start gap-2 font-semibold">
            <Clock className="mt-0.5 size-4 shrink-0 text-brand-text" /> <span className="tabular-nums">{when}</span>
          </li>
        )}
        {rest.map((line) => (
          <li key={line} className="flex items-start gap-2 text-muted-foreground">
            <Info className="mt-0.5 size-4 shrink-0" /> <span className="break-words">{line}</span>
          </li>
        ))}
      </ul>

      {status === 'PENDING' && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button onClick={() => act('approve')} disabled={!!busy}>
            <Check /> {busy === 'approve' ? 'Adding…' : 'Confirm'}
          </Button>
          <Button variant="ghost" onClick={() => act('reject')} disabled={!!busy}>
            <X /> Cancel
          </Button>
          <span className="text-xs text-muted-foreground">Nothing is saved until you confirm · {minutesLeft(approval.expiresAt)} min left</span>
        </div>
      )}
      {status === 'EXECUTING' && <p className="mt-4 text-sm font-semibold text-muted-foreground">Saving…</p>}
      {status === 'APPROVED' && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <p className="inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-edge bg-mint/10 px-3 py-1 text-sm font-bold text-mint">
            <Check className="size-4" /> {approval.resultText ?? 'Done.'}
          </p>
          <Button variant="outline" size="sm" nativeButton={false} render={<Link to="/app/calendar" />}>
            <CalendarCheck /> Open calendar
          </Button>
        </div>
      )}
      {status === 'REJECTED' && <p className="mt-4 text-sm font-semibold text-muted-foreground">Cancelled. Nothing was changed.</p>}
      {status === 'EXPIRED' && <p className="mt-4 text-sm font-semibold text-muted-foreground">This expired after 15 minutes. Nothing was changed — ask Pimon again.</p>}
      {status === 'FAILED' && <p className="mt-4 text-sm font-semibold text-destructive">{approval.resultText ?? 'It couldn’t be done.'} Nothing was changed.</p>}
    </section>
  )
}
