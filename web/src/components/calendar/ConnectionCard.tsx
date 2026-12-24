import { AlertTriangle, CalendarCheck, CalendarX, RefreshCw } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import type { MyCalendar } from '@/types/calendar'
import { Button } from '@/components/ui/button'

const PROVIDER_LABEL = {
  GOOGLE: 'Google Calendar',
  MICROSOFT: 'Outlook Calendar',
} as const

/** Your Google / Microsoft calendar connection: connected, missing or needing a reconnect. */
export default function ConnectionCard({ data }: { data: MyCalendar }) {
  const { continueWith } = useAuth()
  const { status, provider, email } = data.calendar
  const slug = provider === 'MICROSOFT' ? 'microsoft' : 'google'
  return (
    <section className="panel p-5" aria-label="Your calendar">
      <h2 className="font-semibold">Your calendar</h2>
      {status === 'connected' ? (
        <div className="mt-3 flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-mint/15 text-mint">
            <CalendarCheck className="size-5" />
          </span>
          <div className="min-w-0">
            <p className="font-bold">{provider ? PROVIDER_LABEL[provider] : 'Calendar'} connected</p>
            <p className="truncate text-sm text-muted-foreground">{email}</p>
            <p className="mt-2 text-sm text-muted-foreground">Only you see your meeting details. Colleagues just see when you’re busy.</p>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-rose/15 text-rose">
            {status === 'reconnect' ? <AlertTriangle className="size-5" /> : <CalendarX className="size-5" />}
          </span>
          <div className="min-w-0">
            <p className="font-bold">{status === 'reconnect' ? 'Your calendar needs reconnecting' : 'No calendar connected'}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {status === 'reconnect'
                ? 'We lost access to your calendar. Sign in again to fix it.'
                : 'Connect it so people know when you’re free.'}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" onClick={() => continueWith(slug)}>
                {status === 'reconnect' ? <RefreshCw /> : <CalendarCheck />} {status === 'reconnect' ? 'Reconnect' : 'Connect Google'}
              </Button>
              {status !== 'reconnect' && (
                <Button size="sm" variant="outline" onClick={() => continueWith('microsoft')}>
                  Connect Microsoft
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
