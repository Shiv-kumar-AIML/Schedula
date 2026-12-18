import { Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { avatarColor, cn } from '@/lib/utils'

export interface ConfirmCardProps {
  title: string
  when: string
  /** Initials shown as an overlapping avatar stack. */
  people?: string[]
  attendees: string
  onConfirm?: () => void
  onChange?: () => void
  confirmed?: boolean
  confirmLabel?: string
  changeLabel?: string
  confirmedText?: string
  className?: string
}

// The moment Pimon stops and asks (design screen 01): title + "Needs your OK", when, who, and
// the two choices. Same shape in the landing demo and the "You stay in control" section.
export default function ConfirmCard({
  title,
  when,
  people = [],
  attendees,
  onConfirm,
  onChange,
  confirmed,
  confirmLabel = 'Send invites',
  changeLabel = 'Try another time',
  confirmedText = 'Invites sent. It’s on everyone’s calendar.',
  className,
}: ConfirmCardProps) {
  return (
    <div className={cn('bento p-4', className)}>
      <div className="flex items-start justify-between gap-3">
        <p className="font-semibold">{title}</p>
        {!confirmed && (
          <span className="shrink-0 rounded-md bg-rose/15 px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-rose-text">Needs your OK</span>
        )}
      </div>
      <p className="mt-1.5 text-sm text-muted-foreground">{when}</p>
      <div className="mt-3 flex items-center gap-2.5">
        {people.length > 0 && (
          <span className="flex">
            {people.map((p, i) => (
              <span
                key={p}
                className={cn('flex size-8 items-center justify-center rounded-full text-[11px] font-semibold text-white ring-2 ring-background', i > 0 && '-ml-1.5')}
                style={{ background: avatarColor(p) }}
              >
                {p}
              </span>
            ))}
          </span>
        )}
        <span className="text-sm text-muted-foreground">{attendees}</span>
      </div>
      {confirmed ? (
        <p className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-mint/12 px-2.5 py-1 text-sm font-semibold text-mint">
          <Check className="size-4" /> {confirmedText}
        </p>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={onConfirm}>{confirmLabel}</Button>
          {onChange && (
            <Button variant="outline" onClick={onChange}>
              {changeLabel}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
