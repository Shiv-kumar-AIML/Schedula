import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarPlus, Phone, Siren, Video } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/AuthContext'
import { callChat, isConflict, roomNow, stateText, whoIsFreeNow } from '@/lib/calls'
import { apiErrorMessage, cn } from '@/lib/utils'
import { useChatStore } from '@/store/useChatStore'
import type { PersonCheck } from '@/types/calendar'
import type { ConversationSummary } from '@/types/chat'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { PersonAvatar } from './ChatAvatar'

const CALL_PEOPLE_MAX = 50

// "Call" in a chat (D46). Before anyone's phone rings you see who's free: a normal call leaves
// people in a meeting or on leave alone, an urgent one rings everybody.
export default function CallButton({ conversation, onSchedule }: { conversation: ConversationSummary; onSchedule: () => void }) {
  const { me } = useAuth()
  const navigate = useNavigate()
  const members = useChatStore((s) => s.members[conversation.id])
  const online = useChatStore((s) => s.online)
  const thread = useChatStore((s) => s.threads[conversation.id])
  const [open, setOpen] = useState(false)
  const [checks, setChecks] = useState<PersonCheck[] | null>(null)
  const [checkFailed, setCheckFailed] = useState(false)
  const [starting, setStarting] = useState<'call' | 'urgent' | null>(null)
  const tz = me?.user.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone
  const myId = me?.user.id

  const others = useMemo(() => (members ?? []).filter((m) => m.userId !== myId && m.isActive !== false), [members, myId])
  const live = useMemo(() => (thread?.messages ?? []).findLast((m) => m.call?.instant && m.call.status === 'LIVE')?.call ?? null, [thread?.messages])
  const tooMany = others.length > CALL_PEOPLE_MAX
  const ids = others.map((m) => m.userId).join()

  useEffect(() => {
    if (!open || !ids || tooMany) return
    let current = true
    setChecks(null)
    setCheckFailed(false)
    whoIsFreeNow(ids.split(','), tz)
      .then((people) => current && setChecks(people))
      .catch(() => current && setCheckFailed(true))
    return () => {
      current = false
    }
  }, [open, ids, tooMany, tz])

  const start = async (urgent: boolean) => {
    setStarting(urgent ? 'urgent' : 'call')
    try {
      const call = await callChat(conversation.id, { urgent })
      if (call.created && call.notRung.length)
        toast(`${call.notRung.map((p) => p.name.split(' ')[0]).join(', ')} ${call.notRung.length === 1 ? 'is' : 'are'} busy, so it didn’t ring for them. They’ll see it in the chat.`)
      setOpen(false)
      navigate(roomNow(call.meetingId))
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Couldn’t start the call.'))
    } finally {
      setStarting(null)
    }
  }

  if (live)
    return (
      <Button size="sm" disabled={!!starting} onClick={() => start(false)}>
        <Video /> Join call
      </Button>
    )
  if (members && !others.length) return null

  const quiet = (checks ?? []).filter(isConflict)
  const stateOf = new Map((checks ?? []).map((c) => [c.userId, c]))

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" size="sm" aria-label="Call" />}>
        <Phone className="text-mint" /> <span className="hidden sm:inline">Call</span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 max-w-[92vw] p-0">
        <div className="px-4 pt-3.5 pb-2">
          <p className="text-sm font-semibold">Call {conversation.kind === 'DIRECT' ? (others[0]?.name ?? 'them') : 'everyone here'}</p>
          <p className="text-xs text-muted-foreground">{tooMany ? `A call can ring up to ${CALL_PEOPLE_MAX} people. Schedule a meeting instead.` : 'It starts right away, in its own room.'}</p>
        </div>
        {!tooMany && (
          <ul className="max-h-56 space-y-0.5 overflow-y-auto px-2 pb-2" aria-label="Who’s free">
            {others.map((m) => {
              const check = stateOf.get(m.userId)
              return (
                <li key={m.userId} className="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
                  <PersonAvatar person={m} size="sm" presence />
                  <span className="min-w-0 flex-1 truncate text-sm">{m.name}</span>
                  {check ? (
                    <span className={cn('shrink-0 text-xs', isConflict(check) ? 'text-rose-text' : check.state === 'free' ? 'text-mint' : 'text-muted-foreground')}>{stateText(check, tz)}</span>
                  ) : checkFailed ? (
                    <span className="text-xs text-muted-foreground">{online[m.userId] ? 'Online' : 'Offline'}</span>
                  ) : (
                    <Skeleton className="h-3.5 w-14" />
                  )}
                </li>
              )
            })}
          </ul>
        )}
        <div className="space-y-2 border-t border-border p-3">
          {!tooMany && (
            <Button className="w-full" disabled={!!starting} onClick={() => start(false)}>
              <Phone /> {starting === 'call' ? 'Starting…' : 'Call now'}
            </Button>
          )}
          {quiet.length > 0 && (
            <>
              <Button variant="destructive" className="w-full" disabled={!!starting} onClick={() => start(true)}>
                <Siren /> {starting === 'urgent' ? 'Starting…' : 'Urgent: ring everyone'}
              </Button>
              <p className="text-xs text-muted-foreground">
                “Call now” doesn’t ring for {quiet.map((p) => p.name.split(' ')[0]).slice(0, 3).join(', ')}
                {quiet.length > 3 && ` and ${quiet.length - 3} more`}.
              </p>
            </>
          )}
          <Button
            variant="ghost"
            className="w-full"
            onClick={() => {
              setOpen(false)
              onSchedule()
            }}
          >
            <CalendarPlus /> Schedule it instead
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
