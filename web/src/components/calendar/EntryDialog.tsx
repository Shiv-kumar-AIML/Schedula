import { useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronDown, FileText, Lock, Paperclip, Siren, Trash2, Users, X, Zap } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { useAuth } from '@/contexts/AuthContext'
import { isConflict, roomNow } from '@/lib/calls'
import { apiErrorMessage, cn } from '@/lib/utils'
import { addDays, toMinutes, todayIn, zonedParts } from '@/lib/zonedDate'
import type { EntryDraft, PersonCheck, SkedulaEntryKind, TimeSuggestion } from '@/types/calendar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import FormField from '@/components/shared/FormField'
import PeoplePicker from '@/components/people/PeoplePicker'
import AvailabilityPanel, { AvailabilitySummary } from './AvailabilityPanel'
import { useTimeCheck } from './useTimeCheck'

// Plan (or change) a meeting with colleagues, or block busy time for yourself. While you choose,
// it checks everyone's calendar (D45): a clash is shown with better times, and saving over one is
// a choice ("Invite anyway", or "Urgent"), never an accident. Times are in your Skedula timezone.

const QUICK_MINUTES = [15, 30, 45, 60]
const ROOM_OPENS_MS = 15 * 60_000

type Errors = Partial<Record<'title' | 'end' | 'endDate' | 'form' | 'files', string>>

// Documents for Pimon to answer from in the meeting (D44, docs/08). Uploaded right after the
// meeting is saved, to the same route as the meeting page; the API checks the type from the bytes.
const DOC_ACCEPT = '.pdf,.docx,.pptx,.txt,.md,.csv'
const DOC_TYPES = /\.(pdf|docx|pptx|txt|md|csv)$/i
const DOC_MAX_BYTES = 20 * 1024 * 1024
const DOC_LIMIT = 20

const KINDS: { kind: SkedulaEntryKind; label: string; icon: typeof Users }[] = [
  { kind: 'MEETING', label: 'Meeting', icon: Users },
  { kind: 'BUSY', label: 'Busy time', icon: Lock },
]

const pad = (n: number) => String(n).padStart(2, '0')
const hhmm = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`
const lengthText = (mins: number) => {
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return [h ? `${h} h` : '', m ? `${m} min` : ''].filter(Boolean).join(' ')
}

export default function EntryDialog({ draft, timeZone, onClose, onSaved }: { draft: EntryDraft | null; timeZone: string; onClose: () => void; onSaved: () => void }) {
  return (
    <Dialog open={!!draft} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[92dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        {draft && <EntryForm key={draft.id ?? `${draft.date}${draft.start}`} initial={draft} timeZone={timeZone} onClose={onClose} onSaved={onSaved} />}
      </DialogContent>
    </Dialog>
  )
}

interface ConflictBody {
  code?: string
  message?: string
  conflicts?: PersonCheck[]
  suggestions?: TimeSuggestion[]
  timeZone?: string
}

function EntryForm({ initial, timeZone, onClose, onSaved }: { initial: EntryDraft; timeZone: string; onClose: () => void; onSaved: () => void }) {
  const [d, setD] = useState(initial)
  const [errors, setErrors] = useState<Errors>({})
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const [more, setMore] = useState(!!(initial.location || initial.notes))
  const fileInput = useRef<HTMLInputElement>(null)
  const availability = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const myId = useAuth().me?.user.id
  const editing = !!initial.id
  const isMeeting = d.kind === 'MEETING'
  const live = useTimeCheck(d)
  const conflicts = isMeeting && !d.allDay ? (live.check?.people ?? []).filter(isConflict) : []
  const minutes = toMinutes(d.end || '0:0') - toMinutes(d.start || '0:0')

  const set = <K extends keyof EntryDraft>(key: K, value: EntryDraft[K], clear?: keyof Errors) => {
    setD((prev) => ({ ...prev, [key]: value }))
    setErrors((prev) => ({ ...prev, form: undefined, ...(clear ? { [clear]: undefined } : {}) }))
  }

  /** Moving the start keeps the length, as calendars do. */
  const setStart = (start: string) => {
    setD((prev) => {
      const length = toMinutes(prev.end) - toMinutes(prev.start)
      return { ...prev, start, end: start && length > 0 ? hhmm(Math.min(toMinutes(start) + length, 23 * 60 + 59)) : prev.end }
    })
    setErrors((prev) => ({ ...prev, form: undefined, end: undefined }))
  }
  const setLength = (mins: number) => set('end', hhmm(Math.min(toMinutes(d.start) + mins, 23 * 60 + 59)), 'end')
  const setTimes = (start: Date, end: Date) => {
    const a = zonedParts(start, timeZone)
    const b = zonedParts(end, timeZone)
    setD((prev) => ({ ...prev, date: a.key, endDate: a.key, start: hhmm(a.minutes), end: b.key === a.key ? hhmm(b.minutes) : '23:59' }))
    setErrors((prev) => ({ ...prev, form: undefined, end: undefined }))
  }
  const startNow = () => setTimes(new Date(), new Date(Date.now() + (minutes > 0 ? minutes : 30) * 60_000))

  const validate = (): Errors => {
    const e: Errors = {}
    if (!d.title.trim()) e.title = 'Give it a title'
    if (d.allDay && d.endDate < d.date) e.endDate = 'The last day must be on or after the first'
    if (!d.allDay && (!d.start || !d.end || toMinutes(d.end) <= toMinutes(d.start))) e.end = 'The end must be after the start'
    return e
  }

  const addFiles = (picked: FileList | null) => {
    const list = [...(picked ?? [])]
    const bad = list.find((f) => !DOC_TYPES.test(f.name)) ?? list.find((f) => f.size > DOC_MAX_BYTES)
    if (bad) return setErrors((e) => ({ ...e, files: DOC_TYPES.test(bad.name) ? `${bad.name} is over 20 MB.` : `${bad.name}: Pimon reads PDF, Word (.docx), PowerPoint (.pptx) and text files.` }))
    const next = [...files, ...list.filter((f) => !files.some((x) => x.name === f.name && x.size === f.size))]
    if (next.length > DOC_LIMIT) return setErrors((e) => ({ ...e, files: `Up to ${DOC_LIMIT} documents per meeting.` }))
    setFiles(next)
    setErrors((e) => ({ ...e, files: undefined }))
    if (fileInput.current) fileInput.current.value = ''
  }

  /** After the meeting is saved: upload the chosen documents. A failed file doesn't undo the meeting. */
  const uploadFiles = async (meetingId: string) => {
    let failed = 0
    for (const file of files) {
      const form = new FormData()
      form.append('file', file)
      try {
        await api.post(`/meetings/${encodeURIComponent(meetingId)}/documents`, form)
      } catch (err) {
        failed += 1
        toast.error(`${file.name}: ${apiErrorMessage(err, 'couldn’t be added')}`)
      }
    }
    return files.length - failed
  }

  const save = async (event: FormEvent) => {
    event.preventDefault()
    const found = validate()
    if (Object.keys(found).length) return setErrors(found)
    setSaving(true)
    const urgent = isMeeting && d.urgent
    const body = {
      kind: d.kind,
      title: d.title.trim(),
      notes: d.notes.trim() || null,
      location: isMeeting ? d.location.trim() || null : null,
      allDay: d.allDay,
      date: d.date,
      ...(d.allDay ? { endDate: d.endDate } : { start: d.start, end: d.end }),
      attendeeIds: isMeeting ? d.attendeeIds : [],
      urgent,
      // The clashes shown on screen when you pressed the button. A new one comes back as a 409.
      acceptedConflicts: conflicts.map((p) => p.userId),
      ...(!editing && isMeeting && d.chatConversationId ? { chatConversationId: d.chatConversationId } : {}),
    }
    try {
      let meetingId: string | undefined = initial.id
      let startsAt = Infinity
      if (editing) await api.put(`/calendar/entries/${encodeURIComponent(initial.id!)}`, body)
      else {
        const { data } = await api.post<{ event?: { start: string; skedula?: { id?: string } } }>('/calendar/entries', body)
        meetingId = data.event?.skedula?.id
        if (data.event && !d.allDay) startsAt = Date.parse(data.event.start)
      }
      const added = isMeeting && files.length && meetingId ? await uploadFiles(meetingId) : 0
      const docs = added ? ` Pimon is reading ${added === 1 ? 'the document' : `${added} documents`}.` : ''
      toast.success((editing ? 'Saved' : !isMeeting ? 'Busy time added' : d.attendeeIds.length ? `Meeting added. ${d.attendeeIds.length === 1 ? '1 person has' : `${d.attendeeIds.length} people have`} been invited.` : 'Meeting added') + docs)
      onSaved()
      // An emergency that starts now: go in, and everyone's screen rings.
      if (!editing && urgent && meetingId && d.attendeeIds.length && startsAt - Date.now() < ROOM_OPENS_MS) navigate(`${roomNow(meetingId)}&ring=1`)
    } catch (err) {
      const conflict = (err as { response?: { status?: number; data?: ConflictBody } }).response
      if (conflict?.status === 409 && conflict.data?.code === 'CONFLICT') {
        // Someone's calendar filled up since the last check: show it, and let the person decide.
        const { conflicts: now = [], suggestions = [], timeZone: zone = timeZone } = conflict.data
        const seen = (live.check?.people ?? []).filter((p) => !now.some((c) => c.userId === p.userId))
        live.replace({ timeZone: zone, people: [...now, ...seen], suggestions })
        setErrors({ form: 'Not saved yet: someone can’t make this time. Pick another, or press the button again to go ahead.' })
      } else setErrors({ form: apiErrorMessage(err, 'Couldn’t save it. Try again.') })
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    setSaving(true)
    try {
      await api.delete(`/calendar/entries/${encodeURIComponent(initial.id!)}`)
      toast.success(isMeeting && initial.attendeeIds.length ? 'Meeting cancelled. Everyone invited has been told.' : 'Removed from your calendar')
      onSaved()
    } catch (err) {
      setErrors({ form: apiErrorMessage(err, 'Couldn’t remove it.') })
      setSaving(false)
    }
  }

  const submitText = saving ? 'Saving…' : isMeeting && d.urgent ? (editing ? 'Save as urgent' : 'Book urgent meeting') : conflicts.length ? (editing ? 'Save anyway' : d.attendeeIds.length ? 'Invite anyway' : 'Add anyway') : editing ? 'Save' : isMeeting && d.attendeeIds.length ? 'Send invite' : 'Add'

  return (
    <form onSubmit={save} noValidate className="flex min-h-0 flex-1 flex-col">
      <header className="shrink-0 border-b border-border px-5 pt-5 pb-4">
        <DialogTitle className="text-xl">{editing ? (isMeeting ? 'Change meeting' : 'Change busy time') : isMeeting ? 'New meeting' : 'Block busy time'}</DialogTitle>
        <DialogDescription className="mt-1">
          {isMeeting ? 'Everyone’s calendar is checked while you choose.' : 'Only you see the title. Others just see that you’re busy.'} Times are in {timeZone.replace(/_/g, ' ')}.
        </DialogDescription>
      </header>

      <div className="relative min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
        {!editing && !d.chatConversationId && (
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1" role="radiogroup" aria-label="What is it?">
            {KINDS.map((k) => (
              <button
                key={k.kind}
                type="button"
                role="radio"
                aria-checked={d.kind === k.kind}
                onClick={() => set('kind', k.kind)}
                className={cn('flex h-9 items-center justify-center gap-2 rounded-lg text-sm font-semibold transition-colors', d.kind === k.kind ? 'bg-popover text-foreground shadow-[var(--shadow-1)]' : 'text-muted-foreground hover:text-foreground')}
              >
                <k.icon className="size-4" /> {k.label}
              </button>
            ))}
          </div>
        )}

        <FormField
          id="entry-title"
          label="Title"
          value={d.title}
          maxLength={200}
          autoFocus
          placeholder={isMeeting ? 'What’s it about?' : 'e.g. Focus time'}
          error={errors.title}
          onChange={(e) => set('title', e.target.value, 'title')}
        />

        {isMeeting && (
          <div className="space-y-1.5">
            <p className="text-sm font-semibold">
              Who {d.attendeeIds.length > 0 && <span className="font-normal text-muted-foreground">· {d.attendeeIds.length} and you</span>}
            </p>
            <PeoplePicker compact selected={d.attendeeIds} onChange={(ids) => set('attendeeIds', ids)} exclude={myId ? [myId] : []} emptyText="No colleagues here yet. Invite people from the People page." />
          </div>
        )}

        <div className="space-y-3">
          <div className="flex items-end gap-3">
            <div className="min-w-0 flex-1 space-y-1.5">
              <Label htmlFor="entry-date">{d.allDay ? 'First day' : 'When'}</Label>
              <Input id="entry-date" type="date" value={d.date} min={addDays(todayIn(timeZone), -365)} onChange={(e) => (set('date', e.target.value, 'endDate'), d.endDate < e.target.value && set('endDate', e.target.value))} />
            </div>
            <label className="flex h-11 shrink-0 cursor-pointer items-center gap-2 text-sm font-medium">
              <input type="checkbox" className="size-4 accent-(--brand)" checked={d.allDay} onChange={(e) => set('allDay', e.target.checked, 'end')} /> All day
            </label>
          </div>
          {d.allDay ? (
            <FormField id="entry-end-date" label="Last day" type="date" value={d.endDate} min={d.date} error={errors.endDate} onChange={(e) => set('endDate', e.target.value, 'endDate')} />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <FormField id="entry-start" label="Starts" type="time" step={300} value={d.start} onChange={(e) => setStart(e.target.value)} />
                <FormField id="entry-end" label="Ends" type="time" step={300} value={d.end} error={errors.end} onChange={(e) => set('end', e.target.value, 'end')} />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {!editing && isMeeting && (
                  <Button type="button" size="xs" variant="outline" onClick={startNow}>
                    <Zap className="text-rose-text" /> Now
                  </Button>
                )}
                {QUICK_MINUTES.map((m) => (
                  <Button key={m} type="button" size="xs" variant={minutes === m ? 'secondary' : 'ghost'} aria-pressed={minutes === m} onClick={() => setLength(m)}>
                    {lengthText(m)}
                  </Button>
                ))}
                {minutes > 0 && !QUICK_MINUTES.includes(minutes) && (
                  <span className={cn('text-xs', minutes > 8 * 60 ? 'font-semibold text-wood-text' : 'text-muted-foreground')} aria-live="polite">
                    {lengthText(minutes)}
                    {minutes > 8 * 60 && ': that’s long. Check AM / PM.'}
                  </span>
                )}
              </div>
            </>
          )}
        </div>

        {isMeeting && !d.allDay && (
          <div ref={availability}>
            <AvailabilityPanel live={live} timeZone={timeZone} onPick={(s) => setTimes(new Date(s.start), new Date(s.end))} />
          </div>
        )}

        {isMeeting && d.attendeeIds.length > 0 && (
          <label className={cn('flex cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-3', d.urgent ? 'border-destructive/40 bg-destructive/10' : 'border-edge')}>
            <Siren className={cn('mt-0.5 size-4 shrink-0', d.urgent ? 'text-destructive' : 'text-muted-foreground')} />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold">Urgent</span>
              <span className="block text-xs text-muted-foreground">For things that can’t wait. Everyone is told it’s urgent, and called if it starts now.</span>
            </span>
            <Switch id="entry-urgent" checked={d.urgent} onCheckedChange={(v) => set('urgent', v)} aria-label="Urgent" />
          </label>
        )}

        {isMeeting && (
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <p className="flex flex-1 items-center gap-1.5 text-sm font-semibold">
                <FileText className="size-4" /> Documents for Pimon <span className="font-normal text-muted-foreground">(optional)</span>
              </p>
              <input ref={fileInput} id="entry-documents" type="file" multiple accept={DOC_ACCEPT} className="sr-only" onChange={(e) => addFiles(e.target.files)} />
              <Button type="button" size="sm" variant="outline" onClick={() => fileInput.current?.click()}>
                <Paperclip /> Attach
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">Pimon can answer questions from them. Guests never see them.</p>
            {files.length > 0 && (
              <ul className="space-y-1">
                {files.map((f) => (
                  <li key={`${f.name}-${f.size}`} className="flex items-center gap-2 rounded-lg bg-muted/60 px-2.5 py-1.5 text-sm">
                    <FileText className="size-4 shrink-0 text-brand-text" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{f.name}</span>
                    <button type="button" aria-label={`Don’t attach ${f.name}`} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => setFiles((list) => list.filter((x) => x !== f))}>
                      <X className="size-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {errors.files && <p className="text-xs text-destructive">{errors.files}</p>}
          </div>
        )}

        {more ? (
          <>
            {isMeeting && <FormField id="entry-location" label="Where (optional)" value={d.location} maxLength={200} placeholder="e.g. Room 2. The video room is always there." onChange={(e) => set('location', e.target.value)} />}
            <div className="space-y-1.5">
              <Label htmlFor="entry-notes">Notes (optional)</Label>
              <Textarea id="entry-notes" value={d.notes} maxLength={2000} rows={3} onChange={(e) => set('notes', e.target.value)} />
            </div>
          </>
        ) : (
          <Button type="button" variant="ghost" size="sm" className="-ml-2.5" onClick={() => setMore(true)}>
            <ChevronDown /> {isMeeting ? 'Add a place or notes' : 'Add notes'}
          </Button>
        )}
      </div>

      <footer className="shrink-0 space-y-3 border-t border-border px-5 py-4">
        {errors.form && (
          <p role="alert" className="rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">
            {errors.form}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {editing &&
            (confirmDelete ? (
              <span className="flex items-center gap-2">
                <Button type="button" variant="destructive" size="sm" disabled={saving} onClick={remove}>
                  Yes, {isMeeting ? 'cancel it' : 'remove'}
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                  Keep
                </Button>
              </span>
            ) : (
              <Button type="button" variant="ghost" size="sm" className="text-destructive" onClick={() => setConfirmDelete(true)}>
                <Trash2 /> {isMeeting ? 'Cancel meeting' : 'Remove'}
              </Button>
            ))}
          {isMeeting && !d.allDay && !confirmDelete && <AvailabilitySummary live={live} onOpen={() => availability.current?.scrollIntoView({ block: 'center' })} />}
          <span className="flex-1" />
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button type="submit" disabled={saving}>
            {submitText}
          </Button>
        </div>
      </footer>
    </form>
  )
}
