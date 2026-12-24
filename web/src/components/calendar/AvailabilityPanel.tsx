import { AlertTriangle, CalendarOff, CheckCircle2, Loader2, Moon } from 'lucide-react'
import { isConflict, stateText, suggestionText } from '@/lib/calls'
import { cn } from '@/lib/utils'
import type { PersonCheck, TimeCheck, TimeSuggestion } from '@/types/calendar'
import type { LiveCheck } from './useTimeCheck'

const first = (name: string) => name.split(' ')[0]

/** The answer in one line, for the panel and the dialog's footer. */
function headlineOf(check: TimeCheck): { conflicts: PersonCheck[]; text: string } {
  const conflicts = check.people.filter(isConflict)
  if (conflicts.length > 1) return { conflicts, text: `${conflicts.length} people have a conflict` }
  if (conflicts.length === 1) return { conflicts, text: `${conflicts[0]!.isYou ? 'You have' : `${first(conflicts[0]!.name)} has`} a conflict` }
  return { conflicts, text: check.people.some((p) => !p.isYou) ? 'Everyone is free' : 'You’re free' }
}

/** Always in sight next to the save button; pressing it shows who is busy and the better times. */
export function AvailabilitySummary({ live, onOpen }: { live: LiveCheck; onOpen: () => void }) {
  if (!live.check) return null
  const { conflicts, text } = headlineOf(live.check)
  const Icon = conflicts.length ? AlertTriangle : CheckCircle2
  return (
    <button type="button" onClick={onOpen} className={cn('flex min-w-0 items-center gap-1.5 rounded-lg py-1 text-left text-sm font-semibold hover:underline', conflicts.length ? 'text-rose-text' : 'text-mint', live.loading && 'opacity-60')}>
      <Icon className="size-4 shrink-0" />
      <span className="truncate">{text}</span>
    </button>
  )
}

// Who can make the chosen time, and better times when someone can't (D45). It shows when people
// are busy, never with what.
export default function AvailabilityPanel({ live, timeZone, onPick }: { live: LiveCheck; timeZone: string; onPick: (slot: TimeSuggestion) => void }) {
  const { check, loading, failed } = live
  if (failed) return <p className="rounded-xl bg-muted px-3.5 py-3 text-sm text-muted-foreground">Couldn’t check calendars just now. You can still save: we’ll check once more then.</p>
  if (!check)
    return loading ? (
      <p className="flex items-center gap-2 rounded-xl bg-muted px-3.5 py-3 text-sm text-muted-foreground" role="status">
        <Loader2 className="size-4 animate-spin" /> Checking calendars…
      </p>
    ) : null

  const { conflicts, text: headline } = headlineOf(check)
  const late = check.people.filter((p) => p.state === 'outside_hours')
  const unknown = check.people.filter((p) => !p.calendarKnown && !p.isYou && !isConflict(p))

  return (
    <section
      aria-label="Who can make it"
      aria-busy={loading}
      data-conflicts={conflicts.length}
      className={cn('rounded-xl border px-3.5 py-3 transition-opacity', conflicts.length ? 'border-rose/40 bg-rose/10' : 'border-mint/30 bg-mint/10', loading && 'opacity-60')}
    >
      <p className={cn('flex items-center gap-2 text-sm font-semibold', conflicts.length ? 'text-rose-text' : 'text-mint')} aria-live="polite">
        {conflicts.length ? <AlertTriangle className="size-4 shrink-0" /> : <CheckCircle2 className="size-4 shrink-0" />}
        <span className="flex-1">{headline}</span>
        {loading && <Loader2 className="size-4 animate-spin" aria-label="Checking again" />}
      </p>
      {conflicts.length > 0 && (
        <ul className="mt-2 space-y-1">
          {conflicts.map((p) => (
            <li key={p.userId} className="flex items-baseline gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate font-medium">{p.isYou ? 'You' : p.name}</span>
              <span className="shrink-0 text-xs text-rose-text">{stateText(p, timeZone)}</span>
            </li>
          ))}
        </ul>
      )}
      {late.length > 0 && (
        <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
          <Moon className="mt-0.5 size-3.5 shrink-0" /> Outside working hours for {late.map((p) => (p.isYou ? 'you' : first(p.name))).join(', ')}
        </p>
      )}
      {unknown.length > 0 && (
        <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
          <CalendarOff className="mt-0.5 size-3.5 shrink-0" /> Only Skedula checked for {unknown.slice(0, 4).map((p) => first(p.name)).join(', ')}
          {unknown.length > 4 && ` and ${unknown.length - 4} more`}: no Google or Outlook calendar connected
        </p>
      )}
      {conflicts.length > 0 && check.suggestions.length > 0 && (
        <div className="mt-3">
          <p className="text-xs font-medium text-muted-foreground">Everyone can make</p>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {check.suggestions.map((s) => (
              <button
                key={s.start}
                type="button"
                title={s.reason}
                onClick={() => onPick(s)}
                className="rounded-full border border-edge bg-popover px-3 py-1.5 text-sm font-medium text-brand-text hover:border-brand/50 hover:bg-brand-soft"
              >
                {suggestionText(s.start, timeZone)}
              </button>
            ))}
          </div>
        </div>
      )}
      {conflicts.length > 0 && check.suggestions.length === 0 && <p className="mt-2 text-xs text-muted-foreground">No time in the next few days suits everyone.</p>}
    </section>
  )
}
