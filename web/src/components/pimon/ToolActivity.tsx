import { Check, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { PimonToolActivity } from '@/types/pimon'

const pastTense = (label: string) => label.replace(/…$/, '')

// What Pimon is doing (live) or did (compact, above its reply). It makes the agent's work
// visible so an answer is never a black box.
export default function ToolActivity({ items, compact }: { items: PimonToolActivity[]; compact?: boolean }) {
  return (
    <ul className={cn('flex flex-wrap gap-1.5', compact ? 'mb-2' : 'mb-1')} aria-label="Pimon’s steps">
      {items.map((item, i) => (
        <li
          key={`${item.name}-${i}`}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full border-2 px-2.5 py-0.5 text-xs font-semibold',
            item.done ? 'border-border bg-muted text-muted-foreground' : 'border-brand bg-brand-soft text-brand-text',
          )}
        >
          {item.done ? <Check className="size-3" /> : <Loader2 className="size-3 animate-spin" />}
          {item.done ? pastTense(item.label) : item.label}
        </li>
      ))}
    </ul>
  )
}
