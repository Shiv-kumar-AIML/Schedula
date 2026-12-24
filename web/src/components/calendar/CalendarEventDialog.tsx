import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Clock, ExternalLink, MapPin, NotebookText, Pencil, UserRound, Users, Video, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { CalendarEvent, EventsResult } from '@/types/calendar'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { KIND_META, PROVIDER_NAME, kindOf, whenText } from './eventKinds'


function Row({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <p className="text-2xs font-semibold text-muted-foreground">{label}</p>
        <div className="text-sm break-words">{children}</div>
      </div>
    </div>
  )
}

// What a click on an entry opens: what it is, when, where, and the way into the real event
// (join the call, or open it in Google/Outlook — changes happen there). Read-only.
export default function CalendarEventDialog({
  event,
  timeZone,
  provider,
  onClose,
  onEdit,
}: {
  event: CalendarEvent | null
  timeZone: string
  provider: EventsResult['provider']
  onClose: () => void
  onEdit: (event: CalendarEvent) => void
}) {
  const meta = event ? KIND_META[kindOf(event)] : null
  const sk = event?.skedula
  return (
    <Dialog open={!!event} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        {event && meta && (
          <div className="space-y-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-bold', meta.tile)}>
                  <meta.icon className="size-3.5" /> {meta.label}
                </span>
                {event.tentative && <span className="rounded-full bg-rose/18 px-2 py-0.5 text-xs font-semibold text-wood-text">Needs your reply</span>}
              </div>
              <DialogTitle className="mt-2 text-xl leading-snug break-words">{event.title}</DialogTitle>
              <DialogDescription className="sr-only">Details of this calendar event</DialogDescription>
            </div>
            <div className="space-y-3">
              <Row icon={Clock} label="When">
                <span className="tabular-nums">{whenText(event, timeZone)}</span>
              </Row>
              {event.location && (
                <Row icon={MapPin} label="Where">
                  {event.location}
                </Row>
              )}
              {sk && (
                <Row icon={UserRound} label="Added in Skedula by">
                  {sk.canEdit ? 'You' : sk.organizer.name}
                </Row>
              )}
              {sk && sk.attendees.length > 0 && (
                <Row icon={Users} label={`With ${sk.attendees.length + 1} people`}>
                  {[sk.canEdit ? 'You' : sk.organizer.name, ...sk.attendees.map((a) => a.name)].join(', ')}
                </Row>
              )}
              {sk?.notes && (
                <Row icon={NotebookText} label="Notes">
                  <span className="whitespace-pre-wrap">{sk.notes}</span>
                </Row>
              )}
              {event.joinUrl && (
                <Row icon={Video} label="Video call">
                  <a href={event.joinUrl} target="_blank" rel="noopener noreferrer" className="font-semibold break-all text-brand-text hover:underline">
                    {new URL(event.joinUrl).hostname}
                  </a>
                </Row>
              )}
            </div>
            {(sk?.canEdit || sk?.kind === 'MEETING') && (
              <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
                {sk?.kind === 'MEETING' && (
                  <Button variant={sk.canEdit ? 'outline' : 'default'} nativeButton={false} render={<Link to={`/app/meetings/${sk.id}`} />}>
                    <Video /> Open meeting
                  </Button>
                )}
                {sk?.canEdit && (
                  <Button onClick={() => onEdit(event)}>
                    <Pencil /> Edit
                  </Button>
                )}
              </div>
            )}
            {(event.joinUrl || event.webUrl) && (
              <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
                {event.webUrl && (
                  <Button variant="outline" nativeButton={false} render={<a href={event.webUrl} target="_blank" rel="noopener noreferrer" />}>
                    <ExternalLink /> {provider ? `Open in ${PROVIDER_NAME[provider]}` : 'Open'}
                  </Button>
                )}
                {event.joinUrl && (
                  <Button nativeButton={false} render={<a href={event.joinUrl} target="_blank" rel="noopener noreferrer" />}>
                    <Video /> Join call
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
