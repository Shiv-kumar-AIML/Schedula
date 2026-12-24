import { useEffect, useState } from 'react'
import { useMatch, useNavigate } from 'react-router-dom'
import { Phone, PhoneOff } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { playRing } from '@/lib/ringtone'
import { roomNow } from '@/lib/calls'
import { cn } from '@/lib/utils'
import { useCallStore } from '@/store/useCallStore'
import { Button } from '@/components/ui/button'
import { PersonAvatar } from './ChatAvatar'

// Someone is calling (D46). Mounted once in the app shell, so it rings on every page. It never
// takes the keyboard away from what you're typing; while you're in a room it stays silent.
export default function IncomingCall() {
  const ringing = useCallStore((s) => s.ringing)
  const stop = useCallStore((s) => s.stop)
  const navigate = useNavigate()
  const room = useMatch('/app/meetings/:id/room')
  const inRoom = room?.params.id
  const [declining, setDeclining] = useState(false)
  const call = ringing.filter((c) => c.id !== inRoom).at(-1)

  const callId = call?.id
  const silent = !!inRoom
  useEffect(() => {
    if (!callId || silent) return
    return playRing()
  }, [callId, silent])

  useEffect(() => {
    if (!callId) return
    const before = document.title
    const ringingTitle = '📞 Incoming call'
    document.title = ringingTitle
    return () => {
      if (document.title === ringingTitle) document.title = before
    }
  }, [callId])

  if (!call) return null

  const answer = () => {
    stop(call.id)
    toast.dismiss() // "Mira started …" is old news once you're in
    navigate(roomNow(call.id))
  }
  const decline = async () => {
    setDeclining(true)
    // Declining is a courtesy to the caller: it stops ringing here even if the request fails.
    await api.post(`/meetings/${encodeURIComponent(call.id)}/rsvp`, { response: 'DECLINED' }).catch(() => {})
    setDeclining(false)
    stop(call.id)
  }

  return (
    <div
      role="alertdialog"
      aria-labelledby="incoming-call-title"
      aria-describedby="incoming-call-detail"
      data-testid="incoming-call"
      className={cn(
        // Above everything, notifications included (sonner sits at 999999999).
        'fixed inset-x-3 top-3 z-[1000000000] rounded-2xl border border-edge bg-popover p-4 shadow-[var(--shadow-2)] backdrop-blur-2xl sm:inset-x-auto sm:right-5 sm:w-96',
        'motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-4',
      )}
    >
      <div className="flex items-center gap-3">
        <span className="relative">
          <span className="absolute inset-0 rounded-full bg-mint/40 motion-safe:animate-ping" aria-hidden />
          <PersonAvatar person={call.from} size="lg" className="relative" />
        </span>
        <div className="min-w-0 flex-1" aria-live="assertive">
          <p id="incoming-call-title" className="flex items-center gap-2 text-base font-semibold">
            <span className="truncate">{call.from.name}</span>
            {call.urgent && <span className="shrink-0 rounded-full bg-destructive/10 px-2 py-0.5 text-2xs font-semibold text-destructive">Urgent</span>}
          </p>
          <p id="incoming-call-detail" className="truncate text-sm text-muted-foreground">
            {call.urgent ? 'Urgent call' : 'Calling you'} · {call.title}
          </p>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <Button variant="destructive" size="lg" disabled={declining} onClick={decline}>
          <PhoneOff /> Can’t talk
        </Button>
        <Button size="lg" onClick={answer}>
          <Phone /> {inRoom ? 'Switch to it' : 'Answer'}
        </Button>
      </div>
    </div>
  )
}
