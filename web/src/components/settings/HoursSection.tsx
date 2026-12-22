import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { apiErrorMessage } from '@/lib/utils'
import type { MyCalendar } from '@/types/calendar'
import { Skeleton } from '@/components/ui/skeleton'
import WorkingHoursCard from '@/components/calendar/WorkingHoursCard'
import ConnectionCard from '@/components/calendar/ConnectionCard'
import SectionTitle from './SectionTitle'

/** Working days, hours and timezone (Pimon books only inside them) and the calendar connection. */
export default function HoursSection() {
  const [data, setData] = useState<MyCalendar | null>(null)

  useEffect(() => {
    let live = true
    api.get<MyCalendar>('/calendar/me').then(
      (r) => live && setData(r.data),
      (err) => live && toast.error(apiErrorMessage(err, 'Could not load your calendar settings.')),
    )
    return () => {
      live = false
    }
  }, [])

  return (
    <div>
      <SectionTitle title="Working hours & calendar">Pimon suggests meetings only inside these hours, in your timezone. Colleagues only ever see when you’re busy.</SectionTitle>
      {!data ? (
        <Skeleton className="h-72" />
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          <WorkingHoursCard key={data.timeZone + data.workingHours.start + data.workingHours.end} data={data} onSaved={setData} />
          <ConnectionCard data={data} />
        </div>
      )}
    </div>
  )
}
