import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { AlertCircle, Info } from 'lucide-react'
import api from '@/lib/api'
import { apiErrorMessage, cn } from '@/lib/utils'
import { daysText, type LeaveBalance, type LeaveQuote, type LeaveRequest } from '@/types/leave'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import FormField from '@/components/shared/FormField'

const dayLabel = (d: string) => new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`))

/**
 * Apply for leave. Every change asks the API for a quote (POST /leave/quote): how many days it
 * counts (weekends, holidays, the sandwich rule), the balance after, who approves, and any rule
 * it breaks — all worked out on the server with the company's own rules. Mount only while open.
 */
export default function ApplyLeaveDialog({ balances, defaultTypeId, onOpenChange, onApplied }: { balances: LeaveBalance[]; defaultTypeId?: string; onOpenChange: (open: boolean) => void; onApplied: (r: LeaveRequest) => void }) {
  const [typeId, setTypeId] = useState(defaultTypeId ?? balances[0]?.leaveType.id ?? '')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [half, setHalf] = useState<'full' | 'first' | 'second'>('full')
  const [startHalf, setStartHalf] = useState(false)
  const [endHalf, setEndHalf] = useState(false)
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<{ start?: string; end?: string }>({})
  const [quote, setQuote] = useState<LeaveQuote | null>(null)
  const [quoteError, setQuoteError] = useState('')
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)

  const endDay = end || start
  const oneDay = !!start && endDay === start
  const body = useMemo(() => {
    if (!typeId || !start || endDay < start) return null
    return {
      leaveTypeId: typeId,
      startDate: start,
      endDate: endDay,
      // One day: either flag makes it a half day; which half is only for the person reading it.
      startHalf: oneDay ? half !== 'full' : startHalf,
      endHalf: oneDay ? false : endHalf,
      reason: [oneDay && half !== 'full' ? (half === 'first' ? 'First half' : 'Second half') : '', reason.trim()].filter(Boolean).join(' — ') || null,
    }
  }, [typeId, start, endDay, oneDay, half, startHalf, endHalf, reason])

  // Live quote, debounced; the reason doesn't change the count, so it isn't a trigger.
  const quoteKey = body ? `${body.leaveTypeId}|${body.startDate}|${body.endDate}|${body.startHalf}|${body.endHalf}` : ''
  useEffect(() => {
    if (!body) {
      setQuote(null)
      return
    }
    let live = true
    const t = setTimeout(() => {
      api
        .post<{ quote: LeaveQuote }>('/leave/quote', { ...body, reason: null })
        .then((r) => live && (setQuote(r.data.quote), setQuoteError('')))
        .catch((err) => live && (setQuote(null), setQuoteError(apiErrorMessage(err, 'Could not check this leave.'))))
    }, 250)
    return () => {
      live = false
      clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteKey])

  const balance = balances.find((b) => b.leaveType.id === typeId)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const e: typeof errors = {}
    if (!start) e.start = 'Pick the first day.'
    if (end && start && end < start) e.end = 'The last day can’t be before the first.'
    setErrors(e)
    if (Object.values(e).some(Boolean) || !body) return
    if (quote?.problems.length) return
    setSaving(true)
    try {
      const { data } = await api.post<{ request: LeaveRequest }>('/leave/requests', body)
      onApplied(data.request)
      onOpenChange(false)
    } catch (err) {
      setFormError(apiErrorMessage(err, 'Could not apply for leave.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Apply for leave</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="leave-type">Leave type</Label>
            <NativeSelect id="leave-type" value={typeId} onChange={(e) => setTypeId(e.target.value)}>
              {balances.map((b) => (
                <NativeSelectOption key={b.leaveType.id} value={b.leaveType.id}>
                  {b.leaveType.name}
                  {b.leaveType.unlimited ? '' : ` — ${daysText(b.available)} left`}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField
              id="leave-start"
              label="From"
              type="date"
              value={start}
              error={errors.start}
              onChange={(e) => (setStart(e.target.value), setErrors((x) => ({ ...x, start: undefined })), end && end < e.target.value && setEnd(''))}
            />
            <FormField id="leave-end" label="To" type="date" min={start || undefined} value={end} placeholder={start} error={errors.end} onChange={(e) => (setEnd(e.target.value), setErrors((x) => ({ ...x, end: undefined })))} />
          </div>
          {start &&
            (oneDay ? (
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Full or half day">
                {(
                  [
                    ['full', 'Full day'],
                    ['first', 'First half'],
                    ['second', 'Second half'],
                  ] as const
                ).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={half === v}
                    onClick={() => setHalf(v)}
                    className={cn('min-h-9 rounded-lg border px-3 text-sm font-medium', half === v ? 'border-transparent bg-brand-soft text-brand-text' : 'border-edge bg-card hover:bg-muted')}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="flex items-center gap-2 text-sm">
                  <Switch checked={startHalf} onCheckedChange={setStartHalf} /> Start after lunch on {dayLabel(start)}
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <Switch checked={endHalf} onCheckedChange={setEndHalf} /> Back after lunch on {dayLabel(endDay)}
                </label>
              </div>
            ))}
          <div className="space-y-1.5">
            <Label htmlFor="leave-reason">Reason (optional)</Label>
            <Textarea id="leave-reason" rows={2} value={reason} maxLength={900} onChange={(e) => setReason(e.target.value)} />
          </div>

          {quote ? (
            <div className={cn('rounded-xl border p-3 text-sm', quote.problems.length ? 'border-destructive/40 bg-destructive/5' : 'border-edge bg-muted/40')} aria-live="polite">
              <p className="font-semibold">
                {daysText(quote.days)} of {quote.leaveType.name}
                {quote.sandwichDays > 0 && <span className="font-normal text-muted-foreground"> · includes {daysText(quote.sandwichDays)} of weekend/holiday (sandwich rule)</span>}
              </p>
              {quote.offDays.length > 0 && quote.sandwichDays === 0 && (
                <p className="mt-0.5 text-xs text-muted-foreground">Not counted: {quote.offDays.map((o) => `${dayLabel(o.day)} (${o.why})`).join(', ')}</p>
              )}
              {!quote.problems.length && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {quote.balanceAfter != null && <>Balance after: {daysText(quote.balanceAfter)}. </>}
                  {quote.leaveType.requiresApproval ? `Goes to ${quote.approver?.name ?? 'HR'} to approve.` : 'Approved straight away — this type needs no approval.'}
                </p>
              )}
              {quote.problems.map((p) => (
                <p key={p} className="mt-1 flex items-start gap-1.5 text-destructive">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" /> {p}
                </p>
              ))}
            </div>
          ) : quoteError ? (
            <p className="text-sm text-destructive">{quoteError}</p>
          ) : (
            balance?.nextCredit &&
            !balance.leaveType.unlimited && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Info className="size-3.5" /> Next credit: {daysText(balance.nextCredit.days)} on {dayLabel(balance.nextCredit.on)}.
              </p>
            )
          )}
          {formError && <p className="text-sm font-medium text-destructive">{formError}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !balances.length || !!quote?.problems.length}>
              {saving ? 'Applying…' : quote && !quote.leaveType.requiresApproval ? 'Book leave' : 'Apply'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
