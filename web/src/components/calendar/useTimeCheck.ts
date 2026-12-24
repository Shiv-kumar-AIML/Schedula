import { useEffect, useState } from 'react'
import api from '@/lib/api'
import { toMinutes } from '@/lib/zonedDate'
import type { EntryDraft, TimeCheck } from '@/types/calendar'

const WAIT_MS = 400

export interface LiveCheck {
  /** The latest answer. While a new one loads, the old one stays (dimmed) so nothing jumps. */
  check: TimeCheck | null
  loading: boolean
  failed: boolean
}

/**
 * Who can make this time (POST /calendar/conflicts, D45), kept up to date while the person edits
 * the date, the times or the people. Only for meetings with a real start and end.
 */
export function useTimeCheck(d: EntryDraft): LiveCheck & { replace: (check: TimeCheck) => void } {
  const [state, setState] = useState<LiveCheck>({ check: null, loading: false, failed: false })
  const wanted = d.kind === 'MEETING' && !d.allDay && !!d.date && !!d.start && !!d.end && toMinutes(d.end) > toMinutes(d.start)
  const people = d.attendeeIds.join()

  useEffect(() => {
    if (!wanted) return setState({ check: null, loading: false, failed: false })
    let current = true
    setState((s) => ({ ...s, loading: true, failed: false }))
    const timer = window.setTimeout(() => {
      api
        .post<TimeCheck>('/calendar/conflicts', { date: d.date, start: d.start, end: d.end, attendeeIds: people ? people.split(',') : [], ...(d.id ? { excludeId: d.id } : {}) })
        .then(({ data }) => current && setState({ check: data, loading: false, failed: false }))
        .catch(() => current && setState({ check: null, loading: false, failed: true }))
    }, WAIT_MS)
    return () => {
      current = false
      window.clearTimeout(timer)
    }
  }, [wanted, d.date, d.start, d.end, d.id, people])

  return { ...state, replace: (check) => setState({ check, loading: false, failed: false }) }
}
