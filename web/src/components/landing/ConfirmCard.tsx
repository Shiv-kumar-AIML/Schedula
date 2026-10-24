import { CalendarCheck, Video } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export interface ConfirmCardProps {
  title: string
  when: string
  attendees: string
  onConfirm?: () => void
  onChange?: () => void
  confirmed?: boolean
  confirmLabel?: string
  confirmedText?: string
  className?: string
}

// The moment Pimon stops and asks. Same shape in the landing demo and (later) in chat.
export default function ConfirmCard({
  title,
  when,
  attendees,
  onConfirm,
  onChange,
  confirmed,
  confirmLabel = 'Send invites',
  confirmedText = 'Invites sent. It’s on everyone’s calendar.',
  className,
}: ConfirmCardProps) {
  return (
    <div
      className={cn(
        'rounded-lg border bg-ink-raised/90 p-4 shadow-[0_0_0_1px_color-mix(in_oklch,var(--ember)_25%,transparent),0_18px_50px_-20px_color-mix(in_oklch,var(--ember)_45%,transparent)]',
        className,
      )}
    >
      <p className="font-heading text-[15px] font-semibold">{title}</p>
      <dl className="mt-3 space-y-1.5 text-sm text-muted-foreground">
        <div className="flex items-center gap-2">
          <CalendarCheck className="size-4 text-cyan" />
          <dt className="sr-only">When</dt>
          <dd>{when}</dd>
        </div>
        <div className="flex items-center gap-2">
          <Video className="size-4 text-cyan" />
          <dt className="sr-only">Who and where</dt>
          <dd>{attendees}</dd>
        </div>
      </dl>
      {confirmed ? (
        <p className="mt-4 text-sm font-medium text-cyan">{confirmedText}</p>
      ) : (
        <div className="mt-4 flex gap-2">
          <Button size="lg" onClick={onConfirm} className="bg-ember px-4 text-ember-ink hover:bg-ember/85">
            {confirmLabel}
          </Button>
          {onChange && (
            <Button size="lg" variant="ghost" onClick={onChange} className="px-3">
              Change time
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
