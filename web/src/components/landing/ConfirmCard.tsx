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
        'tile-1 bento p-4',
        className,
      )}
    >
      <p className="font-heading text-base font-bold">{title}</p>
      <dl className="mt-3 space-y-1.5 text-sm font-medium text-muted-foreground">
        <div className="flex items-center gap-2">
          <CalendarCheck className="size-4 text-brand-text" />
          <dt className="sr-only">When</dt>
          <dd>{when}</dd>
        </div>
        <div className="flex items-center gap-2">
          <Video className="size-4 text-brand-text" />
          <dt className="sr-only">Who and where</dt>
          <dd>{attendees}</dd>
        </div>
      </dl>
      {confirmed ? (
        <p className="mt-4 inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-edge bg-card px-3 py-1 text-sm font-bold text-mint">✓ {confirmedText}</p>
      ) : (
        <div className="mt-4 flex gap-2">
          <Button size="lg" onClick={onConfirm} className="px-4">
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
