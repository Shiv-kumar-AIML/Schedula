import { useState, type FormEvent } from 'react'
import { CalendarHeart } from 'lucide-react'
import api from '@/lib/api'
import { todayDay } from '@/lib/employees'
import { apiErrorMessage } from '@/lib/utils'
import type { Employee } from '@/types/employee'
import { Button } from '@/components/ui/button'
import FormField from '@/components/shared/FormField'

/**
 * "When did you start at <company>?" — for someone whose record was made automatically (the
 * owner, an invite, a join link), asked once. The real first day drives leave and work
 * anniversaries (D41). A member's answer waits for HR's review.
 */
export default function JoiningDateCard({ company, onSaved, className = 'bento p-4' }: { company: string; onSaved: (e: Employee) => void; className?: string }) {
  const [day, setDay] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!day) return setError('Pick your first day.')
    if (day > todayDay()) return setError('That’s in the future.')
    setSaving(true)
    try {
      const { data } = await api.put<{ employee: Employee }>('/employees/me/joining-date', { joiningDate: day })
      onSaved(data.employee)
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not save it.'))
    } finally {
      setSaving(false)
    }
  }
  return (
    <section className={className} aria-labelledby="joining-q">
      <div className="mb-2 flex items-center gap-2">
        <CalendarHeart className="size-4 text-brand-text" />
        <h2 id="joining-q" className="font-semibold">
          When did you start at {company}?
        </h2>
      </div>
      <p className="mb-3 text-sm text-muted-foreground">Your real first day, even if it was years ago. Leave is worked out from it, and Pimon will remember your work anniversary.</p>
      <form onSubmit={submit} noValidate className="flex flex-wrap items-start gap-2">
        <div className="min-w-44 flex-1">
          <FormField id="joining-day" label="First day" type="date" max={todayDay()} value={day} error={error} onChange={(e) => (setDay(e.target.value), setError(''))} />
        </div>
        <Button type="submit" className="mt-6" disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </form>
    </section>
  )
}
