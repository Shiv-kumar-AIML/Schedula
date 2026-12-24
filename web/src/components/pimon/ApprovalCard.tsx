import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AlertTriangle, ArrowRight, CalendarClock, Check, Clock, Copy, Info, Phone, X } from 'lucide-react'
import { toast } from 'sonner'
import { apiErrorMessage, cn } from '@/lib/utils'
import { usePimonStore } from '@/store/usePimonStore'
import type { DecideFn } from '@/lib/approvals'
import { roomNow } from '@/lib/calls'
import type { ApprovalReveal, PimonApproval } from '@/types/pimon'
import { copyText } from '@/lib/employees'
import { Button } from '@/components/ui/button'

// The moment Pimon stops and asks (docs/06 "Approval flow"). What it says comes from the API's
// code, not the model; Confirm runs it once, from the person's own session. After that the card
// shows what really happened.

const minutesLeft = (iso: string) => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 60_000))

/** Where to see the result of each kind of action. */
const RESULT_LINK: { prefix: string; to: string; label: string }[] = [
  { prefix: 'calendar', to: '/app/calendar', label: 'Open calendar' },
  { prefix: 'employee.', to: '/app/people', label: 'Open People' },
  { prefix: 'team.', to: '/app/teams', label: 'Open Teams' },
  { prefix: 'department.', to: '/app/company/setup', label: 'Company setup' },
  { prefix: 'location.', to: '/app/company/setup', label: 'Company setup' },
  { prefix: 'company.', to: '/app/company/setup', label: 'Company setup' },
]

/** The one-time secret (a joining link), shown right after Confirm. It lives only in this card. */
function Reveal({ reveal }: { reveal: ApprovalReveal }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    if (await copyText(reveal.url)) {
      setCopied(true)
      toast.success('Link copied')
    } else toast.error('Copy didn’t work — select the link and copy it.')
  }
  return (
    <div className="mt-3 space-y-1.5">
      <p className="text-xs font-semibold text-muted-foreground">{reveal.label} · shown only now</p>
      <div className="flex items-center gap-2 rounded-lg border border-edge bg-muted p-2">
        <code className="min-w-0 flex-1 truncate text-xs">{reveal.url}</code>
        <Button size="sm" onClick={copy}>
          {copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
    </div>
  )
}

export default function ApprovalCard({
  approval,
  decide: decideHere,
  waitingFor,
  className,
}: {
  approval: PimonApproval
  /** In a chat the card belongs to a message, not to the Pimon page's store. */
  decide?: DecideFn
  /** Set when someone else asked for it: their name. The card is then only to look at. */
  waitingFor?: string | null
  className?: string
}) {
  const storeDecide = usePimonStore((s) => s.decide)
  const decide = decideHere ?? storeDecide
  const navigate = useNavigate()
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null)
  const [reveal, setReveal] = useState<ApprovalReveal | null>(null)
  const link = RESULT_LINK.find((l) => approval.action.startsWith(l.prefix))
  // Calendar cards lead with the time; other cards list every detail the same way.
  const isCalendar = approval.action.startsWith('calendar')
  const isCall = approval.action === 'call.start'
  const Icon = isCall ? Phone : CalendarClock
  const when = isCalendar ? approval.details[0] : undefined
  const rest = isCalendar ? approval.details.slice(1) : approval.details
  const pending = approval.status === 'PENDING' && minutesLeft(approval.expiresAt) > 0
  const status = approval.status === 'PENDING' && !pending ? 'EXPIRED' : approval.status

  const act = async (decision: 'approve' | 'reject') => {
    setBusy(decision)
    try {
      const { approval: after, reveal: secret } = await decide(approval.id, decision)
      if (secret) setReveal(secret)
      // "Start a call": confirming it takes you straight into the room.
      if (after.action === 'call.start' && after.status === 'APPROVED' && after.resultEntityId) navigate(roomNow(after.resultEntityId))
    } catch (err) {
      toast.error(apiErrorMessage(err, decision === 'approve' ? 'Couldn’t do it. Nothing was changed.' : 'Couldn’t cancel it.'))
    } finally {
      setBusy(null)
    }
  }

  return (
    <section aria-label={status !== 'PENDING' ? 'Pimon asked' : waitingFor ? `Waiting for ${waitingFor}` : 'Pimon needs your OK'} className={cn('bento p-4', status === 'PENDING' ? 'tile-1' : 'bg-card', className ?? 'sm:ml-11')}>
      <p className="flex items-center gap-1.5 text-2xs font-semibold text-muted-foreground">
        <Icon className="size-3.5" /> {status !== 'PENDING' ? 'Pimon asked' : waitingFor ? `Waiting for ${waitingFor}’s OK` : 'Needs your OK'}
      </p>
      <p className="mt-1 font-heading text-base leading-snug font-bold">{approval.summary}</p>
      <ul className="mt-2.5 space-y-1 text-sm">
        {when && (
          <li className="flex items-start gap-2 font-semibold">
            <Clock className="mt-0.5 size-4 shrink-0 text-brand-text" /> <span className="tabular-nums">{when}</span>
          </li>
        )}
        {rest.map((line) => (
          <li key={line} className={cn('flex items-start gap-2', line.startsWith('⚠') ? 'font-medium text-rose-text' : 'text-muted-foreground')}>
            {line.startsWith('⚠') ? <AlertTriangle className="mt-0.5 size-4 shrink-0" /> : <Info className="mt-0.5 size-4 shrink-0" />}
            <span className="min-w-0 break-words">{line.replace(/^⚠\s*/, '')}</span>
          </li>
        ))}
      </ul>

      {status === 'PENDING' && !waitingFor && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button onClick={() => act('approve')} disabled={!!busy}>
            {isCall ? <Phone /> : <Check />} {busy === 'approve' ? 'Working…' : isCall ? 'Call now' : 'Confirm'}
          </Button>
          <Button variant="ghost" onClick={() => act('reject')} disabled={!!busy}>
            <X /> Cancel
          </Button>
          <span className="text-xs text-muted-foreground">{isCall ? 'Nobody is called until you confirm' : 'Nothing is saved until you confirm'} · {minutesLeft(approval.expiresAt)} min left</span>
        </div>
      )}
      {status === 'EXECUTING' && <p className="mt-4 text-sm font-semibold text-muted-foreground">Saving…</p>}
      {status === 'APPROVED' && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <p className="inline-flex items-start gap-1.5 rounded-xl border border-edge bg-mint/10 px-3 py-1.5 text-sm font-semibold text-mint">
            <Check className="mt-0.5 size-4 shrink-0" /> {approval.resultText ?? 'Done.'}
          </p>
          {link && (
            <Button variant="outline" size="sm" nativeButton={false} render={<Link to={link.to} />}>
              {link.label} <ArrowRight />
            </Button>
          )}
        </div>
      )}
      {status === 'APPROVED' && reveal && !waitingFor && <Reveal reveal={reveal} />}
      {status === 'REJECTED' && <p className="mt-4 text-sm font-semibold text-muted-foreground">Cancelled. Nothing was changed.</p>}
      {status === 'EXPIRED' && <p className="mt-4 text-sm font-semibold text-muted-foreground">This expired after 15 minutes. Nothing was changed — ask Pimon again.</p>}
      {status === 'FAILED' && <p className="mt-4 text-sm font-semibold text-destructive">{approval.resultText ?? 'It couldn’t be done.'} Nothing was changed.</p>}
    </section>
  )
}
