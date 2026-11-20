import { useState, type FormEvent } from 'react'
import { Lock, Trash2, Users } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { useAuth } from '@/contexts/AuthContext'
import { apiErrorMessage, cn } from '@/lib/utils'
import { addDays, toMinutes, todayIn } from '@/lib/zonedDate'
import type { EntryDraft, SkedulaEntryKind } from '@/types/calendar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import FormField from '@/components/shared/FormField'
import PeoplePicker from '@/components/people/PeoplePicker'

// Add (or change) something on Skedula's own calendar: a meeting with colleagues, or busy time
// just for you. Times are in your Skedula timezone; the API turns them into instants.

/** "1 hour" under the times — and a nudge when it's unusually long (e.g. 1 AM picked instead of 1 PM). */
function DurationHint({ start, end }: { start: string; end: string }) {
  if (!start || !end) return null
  const mins = toMinutes(end) - toMinutes(start)
  if (mins <= 0) return null
  const h = Math.floor(mins / 60)
  const m = mins % 60
  const text = [h ? `${h} hour${h > 1 ? 's' : ''}` : '', m ? `${m} min` : ''].filter(Boolean).join(' ')
  const long = mins > 8 * 60
  return (
    <p className={cn('mt-1.5 text-xs', long ? 'font-semibold text-wood-text' : 'text-muted-foreground')} aria-live="polite">
      {text}
      {long && ' — that’s long. Check AM / PM.'}
    </p>
  )
}

type Errors = Partial<Record<'title' | 'end' | 'endDate' | 'form', string>>

const KINDS: { kind: SkedulaEntryKind; label: string; hint: string; icon: typeof Users }[] = [
  { kind: 'MEETING', label: 'Meeting', hint: 'Invite colleagues; it shows on their calendars too', icon: Users },
  { kind: 'BUSY', label: 'Busy time', hint: 'Just for you; others only see that you’re busy', icon: Lock },
]

export default function EntryDialog({ draft, timeZone, onClose, onSaved }: { draft: EntryDraft | null; timeZone: string; onClose: () => void; onSaved: () => void }) {
  return (
    <Dialog open={!!draft} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-lg overflow-y-auto">
        {draft && <EntryForm key={draft.id ?? `${draft.date}${draft.start}`} initial={draft} timeZone={timeZone} onClose={onClose} onSaved={onSaved} />}
      </DialogContent>
    </Dialog>
  )
}

function EntryForm({ initial, timeZone, onClose, onSaved }: { initial: EntryDraft; timeZone: string; onClose: () => void; onSaved: () => void }) {
  const [d, setD] = useState(initial)
  const [errors, setErrors] = useState<Errors>({})
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const myId = useAuth().me?.user.id
  const editing = !!initial.id

  const set = <K extends keyof EntryDraft>(key: K, value: EntryDraft[K], clear?: keyof Errors) => {
    setD((prev) => ({ ...prev, [key]: value }))
    setErrors((prev) => ({ ...prev, form: undefined, ...(clear ? { [clear]: undefined } : {}) }))
  }

  const validate = (): Errors => {
    const e: Errors = {}
    if (!d.title.trim()) e.title = 'Give it a title'
    if (d.allDay && d.endDate < d.date) e.endDate = 'The last day must be on or after the first'
    if (!d.allDay && toMinutes(d.end) <= toMinutes(d.start)) e.end = 'The end must be after the start'
    return e
  }

  const save = async (event: FormEvent) => {
    event.preventDefault()
    const found = validate()
    if (Object.keys(found).length) return setErrors(found)
    setSaving(true)
    const body = {
      kind: d.kind,
      title: d.title.trim(),
      notes: d.notes.trim() || null,
      location: d.kind === 'MEETING' ? d.location.trim() || null : null,
      allDay: d.allDay,
      date: d.date,
      ...(d.allDay ? { endDate: d.endDate } : { start: d.start, end: d.end }),
      attendeeIds: d.kind === 'MEETING' ? d.attendeeIds : [],
    }
    try {
      if (editing) await api.put(`/calendar/entries/${encodeURIComponent(initial.id!)}`, body)
      else await api.post('/calendar/entries', body)
      toast.success(editing ? 'Saved' : d.kind === 'BUSY' ? 'Busy time added' : d.attendeeIds.length ? `Meeting added for you and ${d.attendeeIds.length} more` : 'Meeting added')
      onSaved()
    } catch (err) {
      setErrors({ form: apiErrorMessage(err, 'Couldn’t save it. Try again.') })
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    setSaving(true)
    try {
      await api.delete(`/calendar/entries/${encodeURIComponent(initial.id!)}`)
      toast.success('Removed from your calendar')
      onSaved()
    } catch (err) {
      setErrors({ form: apiErrorMessage(err, 'Couldn’t remove it.') })
      setSaving(false)
    }
  }

  return (
    <form onSubmit={save} noValidate className="space-y-4">
      <div>
        <DialogTitle className="text-xl">{editing ? 'Change event' : 'Add to your calendar'}</DialogTitle>
        <DialogDescription className="mt-1 text-sm text-muted-foreground">Times are in {timeZone.replace(/_/g, ' ')}.</DialogDescription>
      </div>

      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="What is it?">
        {KINDS.map((k) => {
          const active = d.kind === k.kind
          return (
            <button
              key={k.kind}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => set('kind', k.kind)}
              className={cn('rounded-xl border-[1.5px] p-3 text-left transition-colors', active ? 'border-ink-edge bg-brand-soft shadow-[0_2px_0_var(--ink-pop)]' : 'border-edge bg-card hover:bg-muted')}
            >
              <span className="flex items-center gap-1.5 text-sm font-bold">
                <k.icon className={cn('size-4', active ? 'text-brand-text' : 'text-muted-foreground')} /> {k.label}
              </span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{k.hint}</span>
            </button>
          )
        })}
      </div>

      <FormField
        id="entry-title"
        label="Title"
        value={d.title}
        maxLength={200}
        autoFocus
        placeholder={d.kind === 'BUSY' ? 'e.g. Focus time' : 'e.g. Sprint planning'}
        error={errors.title}
        onChange={(e) => set('title', e.target.value, 'title')}
      />

      <div className="space-y-3">
        <div className="flex items-end gap-3">
          <div className="min-w-0 flex-1 space-y-1.5">
            <Label htmlFor="entry-date">{d.allDay ? 'First day' : 'Date'}</Label>
            <Input id="entry-date" type="date" value={d.date} min={addDays(todayIn(timeZone), -365)} onChange={(e) => (set('date', e.target.value, 'endDate'), d.endDate < e.target.value && set('endDate', e.target.value))} />
          </div>
          <label className="flex h-11 shrink-0 cursor-pointer items-center gap-2 rounded-[10px] border-[1.5px] border-edge bg-card px-3 text-sm font-semibold">
            <input type="checkbox" className="size-4 accent-(--brand)" checked={d.allDay} onChange={(e) => set('allDay', e.target.checked, 'end')} /> All day
          </label>
        </div>
        {d.allDay ? (
          <FormField id="entry-end-date" label="Last day" type="date" value={d.endDate} min={d.date} error={errors.endDate} onChange={(e) => set('endDate', e.target.value, 'endDate')} />
        ) : (
          <div>
            <div className="grid grid-cols-2 gap-3">
              <FormField id="entry-start" label="Starts" type="time" step={900} value={d.start} onChange={(e) => set('start', e.target.value, 'end')} />
              <FormField id="entry-end" label="Ends" type="time" step={900} value={d.end} error={errors.end} onChange={(e) => set('end', e.target.value, 'end')} />
            </div>
            <DurationHint start={d.start} end={d.end} />
          </div>
        )}
      </div>

      {d.kind === 'MEETING' && (
        <>
          <div className="space-y-1.5">
            <p className="flex items-center gap-1.5 text-sm font-semibold">
              <Users className="size-4" /> Invite colleagues {d.attendeeIds.length > 0 && <span className="font-normal text-muted-foreground">({d.attendeeIds.length} + you)</span>}
            </p>
            <PeoplePicker selected={d.attendeeIds} onChange={(ids) => set('attendeeIds', ids)} exclude={myId ? [myId] : []} emptyText="No colleagues here yet. Invite people from the People page." />
          </div>
          <FormField id="entry-location" label="Where (optional)" value={d.location} maxLength={200} placeholder="e.g. Room 2, or a video link" onChange={(e) => set('location', e.target.value)} />
        </>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="entry-notes">Notes (optional)</Label>
        <Textarea id="entry-notes" value={d.notes} maxLength={2000} rows={3} onChange={(e) => set('notes', e.target.value)} />
      </div>

      {d.kind === 'MEETING' && d.attendeeIds.length > 0 && (
        <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">They’ll see it on their Skedula calendar right away. Email invites and adding it to Google/Outlook come with booking.</p>
      )}
      {errors.form && <p className="rounded-lg border-[1.5px] border-destructive/50 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">{errors.form}</p>}

      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
        {editing &&
          (confirmDelete ? (
            <span className="flex items-center gap-2">
              <Button type="button" variant="destructive" size="sm" disabled={saving} onClick={remove}>
                Yes, remove
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                Keep
              </Button>
            </span>
          ) : (
            <Button type="button" variant="ghost" size="sm" className="text-destructive" onClick={() => setConfirmDelete(true)}>
              <Trash2 /> Remove
            </Button>
          ))}
        <span className="flex-1" />
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? 'Saving…' : editing ? 'Save' : 'Add'}
        </Button>
      </div>
    </form>
  )
}
