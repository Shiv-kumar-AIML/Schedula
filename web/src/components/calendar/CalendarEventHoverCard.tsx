import { createPortal } from 'react-dom'
import { Clock, MapPin, Video } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { CalendarEvent, EventsResult } from '@/types/calendar'
import { KIND_META, PROVIDER_NAME, kindOf, whenText } from './eventKinds'

export interface CalendarHover {
  event: CalendarEvent
  /** The hovered chip's box on screen — the card sits beside it. */
  rect: DOMRect
}

const WIDTH = 272
const GAP = 8

/**
 * The quick look while hovering an entry (devices with a real pointer only — on touch a tap
 * opens the details). Says in words what the chip's colour means. Portaled and `fixed` so the
 * calendar's own scrolling can't clip it; `pointer-events-none` so it never steals the hover.
 */
export default function CalendarEventHoverCard({ hover, timeZone, provider }: { hover: CalendarHover | null; timeZone: string; provider: EventsResult['provider'] }) {
  if (!hover) return null
  const { event: e, rect } = hover
  const meta = KIND_META[kindOf(e)]
  const fitsRight = rect.right + GAP + WIDTH <= window.innerWidth - GAP
  const left = fitsRight ? rect.right + GAP : Math.max(GAP, rect.left - GAP - WIDTH)
  const top = Math.min(Math.max(GAP, rect.top), window.innerHeight - 200)
  return createPortal(
    <div role="tooltip" style={{ position: 'fixed', top, left, width: WIDTH }} className="pointer-events-none z-50 overflow-hidden rounded-xl border-[1.5px] border-edge bg-popover text-popover-foreground shadow-[0_4px_0_var(--pop)]">
      <div className={cn('border-t-[3px] px-3.5 pt-3 pb-2.5', meta.top)}>
        <div className="flex items-center justify-between gap-2">
          <span className={cn('inline-flex items-center gap-1.5 text-xs font-bold', meta.text)}>
            <span className={cn('flex size-5 items-center justify-center rounded-md', meta.tile)}>
              <meta.icon className="size-3" />
            </span>
            {meta.label}
          </span>
          {e.tentative && <span className="rounded-full bg-rose/18 px-2 py-0.5 text-[10.5px] font-semibold text-wood-text">Needs your reply</span>}
        </div>
        <p className="mt-1.5 line-clamp-2 text-[13px] leading-snug font-semibold">{e.title}</p>
        <div className="mt-2 space-y-1 text-xs">
          <p className="flex items-start gap-2">
            <Clock className="mt-px size-3.5 shrink-0 text-muted-foreground" /> {whenText(e, timeZone)}
          </p>
          {e.location && (
            <p className="flex items-start gap-2 break-words">
              <MapPin className="mt-px size-3.5 shrink-0 text-muted-foreground" /> {e.location}
            </p>
          )}
          {e.joinUrl && (
            <p className="flex items-start gap-2">
              <Video className="mt-px size-3.5 shrink-0 text-muted-foreground" /> Has a video call link
            </p>
          )}
        </div>
      </div>
      <p className="border-t border-border bg-muted/60 px-3.5 py-2 text-[11px] text-muted-foreground">
        {e.skedula
          ? e.skedula.canEdit
            ? 'Added by you in Skedula · click to see or change it'
            : `Added by ${e.skedula.organizer.name} in Skedula · click for details`
          : `Click for details${provider ? ` · change it in ${PROVIDER_NAME[provider]}` : ''}`}
      </p>
    </div>,
    document.body,
  )
}
