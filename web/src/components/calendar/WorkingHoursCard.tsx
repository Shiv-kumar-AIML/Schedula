import { useMemo, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { apiErrorMessage, cn } from '@/lib/utils'
import type { MyCalendar, WorkingHours } from '@/types/calendar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

const DAYS = [
  { n: 1, short: 'Mon' },
  { n: 2, short: 'Tue' },
  { n: 3, short: 'Wed' },
  { n: 4, short: 'Thu' },
  { n: 5, short: 'Fri' },
  { n: 6, short: 'Sat' },
  { n: 0, short: 'Sun' },
]

/**
 * Working days, hours and timezone. Pimon only proposes meetings inside them. Used on the
 * Calendar page and in the welcome steps (`bare` drops the card frame and heading there).
 */
export default function WorkingHoursCard({ data, onSaved, bare = false, submitLabel = 'Save working hours' }: { data: MyCalendar; onSaved: (d: MyCalendar) => void; bare?: boolean; submitLabel?: string }) {
  const [days, setDays] = useState<number[]>(data.workingHours.days)
  const [start, setStart] = useState(data.workingHours.start)
  const [end, setEnd] = useState(data.workingHours.end)
  const [timeZone, setTimeZone] = useState(data.timeZone)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const zones = useMemo(() => {
    const list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? []
    return list.includes(data.timeZone) ? list : [data.timeZone, ...list]
  }, [data.timeZone])

  const toggle = (n: number) => {
    setDays((d) => (d.includes(n) ? d.filter((x) => x !== n) : [...d, n]))
    setError('')
  }

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!days.length) return setError('Pick at least one working day')
    if (end <= start) return setError('The day must end after it starts')
    setSaving(true)
    try {
      const { data: saved } = await api.put<{ workingHours: WorkingHours; timeZone: string }>('/calendar/working-hours', { days, start, end, timeZone })
      onSaved({ ...data, ...saved })
      toast.success('Working hours saved')
    } catch (err) {
      setError(apiErrorMessage(err, 'Couldn’t save your working hours.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={save} className={bare ? 'space-y-4' : 'panel space-y-4 p-5'} aria-label="Working hours" noValidate>
      {!bare && (
        <div>
          <h2 className="text-xs font-bold tracking-wider text-muted-foreground uppercase">Working hours</h2>
          <p className="mt-1 text-sm text-muted-foreground">Pimon only suggests meeting times inside everyone’s working hours.</p>
        </div>
      )}
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Working days">
        {DAYS.map((d) => (
          <button
            key={d.n}
            type="button"
            aria-pressed={days.includes(d.n)}
            onClick={() => toggle(d.n)}
            className={cn(
              'h-9 min-w-12 rounded-lg border px-2 text-sm font-semibold transition-colors',
              days.includes(d.n) ? 'border-ink-edge bg-brand text-primary-foreground shadow-[var(--shadow-1)]' : 'border-edge bg-card text-muted-foreground hover:bg-muted',
            )}
          >
            {d.short}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="work-start">Starts</Label>
          <Input id="work-start" type="time" step={900} value={start} onChange={(e) => (setStart(e.target.value), setError(''))} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="work-end">Ends</Label>
          <Input id="work-end" type="time" step={900} value={end} onChange={(e) => (setEnd(e.target.value), setError(''))} />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="work-tz">Timezone</Label>
        <select
          id="work-tz"
          value={timeZone}
          onChange={(e) => setTimeZone(e.target.value)}
          className="h-11 w-full rounded-[10px] border border-input bg-card px-3 text-sm outline-none focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/20"
        >
          {zones.map((z) => (
            <option key={z} value={z}>
              {z.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
      </div>
      {error && <p className="text-sm font-medium text-destructive">{error}</p>}
      <Button type="submit" disabled={saving}>
        {saving ? 'Saving…' : submitLabel}
      </Button>
    </form>
  )
}
