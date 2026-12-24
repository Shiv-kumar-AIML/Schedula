import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  BellRing,
  FileText,
  MessageSquare,
  Sparkles,
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
  ScreenShareOff,
  Users,
  Video,
  VideoOff,
  Volume2,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  DisconnectReason,
  Room,
  RoomEvent,
  Track,
  createLocalVideoTrack,
  type LocalVideoTrack,
  type Participant,
  type TrackPublication,
} from 'livekit-client'
import api from '@/lib/api'
import { useAuth } from '@/contexts/AuthContext'
import { usePageTitle } from '@/hooks/usePageTitle'
import { apiErrorMessage, avatarColor, cn, initials } from '@/lib/utils'
import { conversationTitle } from '@/lib/chatFormat'
import { useChatStore } from '@/store/useChatStore'
import type { ChatMessage } from '@/types/chat'
import { MEETINGS_CHANGED_EVENT, type GuestView, type MeetingDetail, type MeetingTicket } from '@/types/meeting'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import MessageList from '@/components/chat/MessageList'
import AskPimon from '@/components/meetings/AskPimon'
import MeetingDocuments from '@/components/meetings/MeetingDocuments'
import ChatComposer from '@/components/chat/ChatComposer'

// A meeting's own video room (docs/07, D42), on our self-hosted LiveKit. The API hands out a
// ticket (POST /meetings/:id/join) only to the organiser and attendees, only for this room, and
// only from 15 minutes before the start. Media goes browser ↔ LiveKit; nothing here is stored.

type Phase = 'lobby' | 'joining' | 'in' | 'left' | 'ended'
// A guest's ticket has no chat (D43).
type Ticket = Omit<MeetingTicket, 'conversationId'> & { conversationId?: string }

const canShareScreen = typeof navigator !== 'undefined' && !!navigator.mediaDevices && 'getDisplayMedia' in navigator.mediaDevices

const avatarOf = (p: Participant): string | null => {
  try {
    return (JSON.parse(p.metadata || '{}') as { avatarUrl?: string | null }).avatarUrl ?? null
  } catch {
    return null
  }
}

/** Plays one track into a <video>; LiveKit attaches and detaches the media itself. */
function TrackVideo({ pub, mirror, fit = 'cover' }: { pub: TrackPublication; mirror?: boolean; fit?: 'cover' | 'contain' }) {
  const ref = useRef<HTMLVideoElement>(null)
  const track = pub.track
  useEffect(() => {
    const el = ref.current
    if (!el || !track) return
    track.attach(el)
    return () => {
      track.detach(el)
    }
  }, [track])
  return <video ref={ref} muted playsInline className={cn('size-full', fit === 'cover' ? 'object-cover' : 'object-contain', mirror && '-scale-x-100')} />
}

/** Remote voices. Hidden; the room's "Turn on sound" button covers browsers that block autoplay. */
function TrackAudio({ pub }: { pub: TrackPublication }) {
  const ref = useRef<HTMLAudioElement>(null)
  const track = pub.track
  useEffect(() => {
    const el = ref.current
    if (!el || !track) return
    track.attach(el)
    return () => {
      track.detach(el)
    }
  }, [track])
  return <audio ref={ref} autoPlay />
}

function Face({ name, avatarUrl, big }: { name: string; avatarUrl: string | null; big?: boolean }) {
  return avatarUrl ? (
    <img src={avatarUrl} alt="" referrerPolicy="no-referrer" className={cn('rounded-full object-cover', big ? 'size-24' : 'size-14')} />
  ) : (
    <span className={cn('flex items-center justify-center rounded-full font-bold text-white', big ? 'size-24 text-2xl' : 'size-14 text-base')} style={{ background: avatarColor(name) }}>
      {initials(name)}
    </span>
  )
}

function Tile({ p, speaking }: { p: Participant; speaking: boolean }) {
  const cam = p.getTrackPublication(Track.Source.Camera)
  const showVideo = !!cam?.track && !cam.isMuted
  const micOn = !!p.getTrackPublication(Track.Source.Microphone) && !p.getTrackPublication(Track.Source.Microphone)?.isMuted
  const name = p.name || 'Someone'
  return (
    <div
      className={cn(
        'relative flex aspect-video min-h-0 items-center justify-center overflow-hidden rounded-2xl bg-white/[0.06] ring-1 ring-white/10 motion-safe:transition-shadow',
        speaking && 'ring-2 ring-mint',
      )}
    >
      {showVideo ? <TrackVideo pub={cam!} mirror={p.isLocal} /> : <Face name={name} avatarUrl={avatarOf(p)} />}
      <span className="absolute bottom-2 left-2 flex max-w-[85%] items-center gap-1.5 truncate rounded-lg bg-black/55 px-2 py-1 text-xs text-white">
        {!micOn && <MicOff className="size-3 shrink-0 text-rose" aria-label="Muted" />}
        <span className="truncate">
          {name}
          {p.isLocal && ' (you)'}
        </span>
      </span>
    </div>
  )
}

function ControlButton({ label, active = true, danger, onClick, children, disabled }: { label: string; active?: boolean; danger?: boolean; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            aria-pressed={danger ? undefined : active}
            disabled={disabled}
            onClick={onClick}
            className={cn(
              'flex size-12 items-center justify-center rounded-full text-white outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-40 [&_svg]:size-5',
              danger ? 'bg-destructive hover:bg-destructive/90' : active ? 'bg-white/15 hover:bg-white/25' : 'bg-white text-neutral-900 hover:bg-white/90',
            )}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function RoomChat({ conversationId, guests }: { conversationId: string; guests: number }) {
  const conversation = useChatStore((s) => s.conversations.find((c) => c.id === conversationId))
  const members = useChatStore((s) => s.members[conversationId])
  const [editingId, setEditingId] = useState<string | null>(null)
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null)

  useEffect(() => {
    const store = useChatStore.getState()
    if (!store.conversations.some((c) => c.id === conversationId)) void store.loadConversations().catch(() => {})
    store.setActive(conversationId)
    void store.loadMessages(conversationId).catch(() => {})
    void store.loadMembers(conversationId).catch(() => {})
    return () => useChatStore.getState().setActive(null)
  }, [conversationId])

  const onEdit = useCallback((m: ChatMessage | null) => setEditingId(m?.id ?? null), [])
  const onReply = useCallback((m: ChatMessage) => setReplyTo(m), [])
  const intro = useMemo(
    () => (
      <p className="py-6 text-center text-xs text-muted-foreground">
        {conversation && conversation.kind !== 'MEETING' ? `This is your ${conversationTitle(conversation)} chat.` : 'The meeting’s chat. It stays after the meeting ends.'}
        {guests > 0 && ' Guests don’t see it.'}
      </p>
    ),
    [guests, conversation],
  )

  if (!conversation) return <p className="p-4 text-sm text-muted-foreground">Loading the chat…</p>
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <MessageList conversation={conversation} members={members} firstUnreadId={null} canModerate={false} editingId={editingId} onEdit={onEdit} onReply={onReply} intro={intro} />
      <div className="border-t border-border p-2">
        <ChatComposer conversation={conversation} placeholder="Message everyone, or @Pimon" replyTo={replyTo} onCancelReply={() => setReplyTo(null)} onEditLast={() => {}} />
      </div>
    </div>
  )
}

export default function MeetingRoom() {
  const { id = '' } = useParams()
  return <VideoRoom meetingId={id} />
}

/**
 * The room, for a member (by meeting id, signed in) or for a guest (by their link's token, D43):
 * a guest gets no chat, no End, no links into the app, and can enter only once it is live.
 */
export function VideoRoom({ meetingId = '', guestToken }: { meetingId?: string; guestToken?: string }) {
  const id = meetingId
  const isGuest = !!guestToken
  const guestPath = `/guest/${encodeURIComponent(guestToken ?? '')}`
  const navigate = useNavigate()
  const { me } = useAuth()
  const [guest, setGuest] = useState<GuestView | null>(null)
  const myName = isGuest ? (guest?.guestName ?? 'Guest') : [me?.user.firstName, me?.user.lastName].filter(Boolean).join(' ') || 'You'
  const [meeting, setMeeting] = useState<MeetingDetail | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [phase, setPhase] = useState<Phase>('lobby')
  // ?join=now (answering or starting a call): straight in, microphone on and camera off.
  const [params, setParams] = useSearchParams()
  const joinNow = !isGuest && params.get('join') === 'now'
  const ringOnJoin = useRef(!isGuest && params.get('ring') === '1')
  const [ringing, setRinging] = useState(false)
  const [micOn, setMicOn] = useState(true)
  const [camOn, setCamOn] = useState(!joinNow)
  const [preview, setPreview] = useState<LocalVideoTrack | null>(null)
  const [ticket, setTicket] = useState<Ticket | null>(null)
  const [panel, setPanel] = useState<'chat' | 'pimon' | 'docs' | 'people' | null>(() => (!guestToken && window.matchMedia?.('(min-width: 1024px)').matches ? 'chat' : null))
  const [, setVersion] = useState(0)
  const [speakers, setSpeakers] = useState<Set<string>>(new Set())
  const [needsAudio, setNeedsAudio] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const roomRef = useRef<Room | null>(null)
  // The connected room, for rendering (the ref is for handlers and cleanup).
  const [room, setRoom] = useState<Room | null>(null)
  const previewRef = useRef<HTMLVideoElement>(null)
  // What the lobby needs, for either kind of visitor.
  const info = isGuest
    ? guest && {
        title: guest.title,
        status: guest.status,
        canJoin: guest.canJoin,
        reason: guest.canJoin ? null : `Waiting for ${guest.organizer} to start the meeting — you’ll be able to join as soon as they do.`,
      }
    : meeting && { title: meeting.title, status: meeting.status, canJoin: meeting.canJoin, reason: meeting.joinBlockedReason }
  usePageTitle(info ? `${info.title} · room` : 'Meeting room')

  const loadGuest = useCallback(
    () =>
      api
        .get<GuestView>(guestPath)
        .then(({ data }) => setGuest(data))
        .catch((err) => {
          if (err?.response?.status === 410) return setPhase('ended')
          setLoadError(err?.response?.status === 404 ? 'This link isn’t valid. Ask the person who invited you for a new one.' : apiErrorMessage(err, 'Could not load the meeting.'))
        }),
    [guestPath],
  )

  useEffect(() => {
    if (isGuest) {
      void loadGuest()
      return
    }
    api
      .get<{ meeting: MeetingDetail }>(`/meetings/${encodeURIComponent(id)}`)
      .then(({ data }) => setMeeting(data.meeting))
      .catch((err) => setLoadError(err?.response?.status === 404 || err?.response?.status === 400 ? 'Meeting not found.' : apiErrorMessage(err, 'Could not load the meeting.')))
  }, [id, isGuest, loadGuest])

  // A guest waiting in the lobby: look again every 10 s until someone has started it.
  useEffect(() => {
    if (!isGuest || phase !== 'lobby' || !guest || guest.canJoin) return
    const t = window.setInterval(() => void loadGuest(), 10_000)
    return () => window.clearInterval(t)
  }, [isGuest, phase, guest, loadGuest])

  // Lobby camera preview (stopped before joining; the room publishes its own track).
  useEffect(() => {
    if (phase !== 'lobby' || !camOn) return
    let track: LocalVideoTrack | null = null
    let cancelled = false
    createLocalVideoTrack({ resolution: { width: 640, height: 360 } })
      .then((t) => {
        if (cancelled) return t.stop()
        track = t
        setPreview(t)
      })
      .catch(() => {
        if (!cancelled) {
          setCamOn(false)
          toast.error('Camera not available. Check the browser’s permission; you can still join with sound.')
        }
      })
    return () => {
      cancelled = true
      track?.stop()
      setPreview(null)
    }
  }, [phase, camOn])

  useEffect(() => {
    const el = previewRef.current
    if (!el || !preview) return
    preview.attach(el)
    return () => {
      preview.detach(el)
    }
  }, [preview])

  // The organiser ended it (pushed as meeting:changed): leave at once, don't wait for LiveKit.
  useEffect(() => {
    const onChanged = (e: Event) => {
      const p = (e as CustomEvent<{ id: string; status?: string }>).detail
      if (isGuest || p?.id !== id || p.status !== 'ENDED' || !roomRef.current) return
      void roomRef.current.disconnect()
      setPhase('ended')
    }
    window.addEventListener(MEETINGS_CHANGED_EVENT, onChanged)
    return () => window.removeEventListener(MEETINGS_CHANGED_EVENT, onChanged)
  }, [id, isGuest])

  // Leaving the page leaves the room.
  useEffect(
    () => () => {
      void roomRef.current?.disconnect()
      roomRef.current = null
    },
    [],
  )

  useEffect(() => {
    if (phase !== 'in') return
    const started = Date.now()
    const t = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => window.clearInterval(t)
  }, [phase])

  const join = async () => {
    setPhase('joining')
    try {
      const { data } = await api.post<Ticket>(isGuest ? `${guestPath}/join` : `/meetings/${encodeURIComponent(id)}/join`)
      const room = new Room({ adaptiveStream: true, dynacast: true })
      roomRef.current = room
      const bump = () => setVersion((v) => v + 1)
      room
        .on(RoomEvent.ParticipantConnected, bump)
        .on(RoomEvent.ParticipantDisconnected, bump)
        .on(RoomEvent.TrackSubscribed, bump)
        .on(RoomEvent.TrackUnsubscribed, bump)
        .on(RoomEvent.TrackMuted, bump)
        .on(RoomEvent.TrackUnmuted, bump)
        .on(RoomEvent.LocalTrackPublished, bump)
        .on(RoomEvent.LocalTrackUnpublished, bump)
        .on(RoomEvent.ActiveSpeakersChanged, (list: Participant[]) => setSpeakers(new Set(list.map((p) => p.identity))))
        .on(RoomEvent.AudioPlaybackStatusChanged, () => setNeedsAudio(!room.canPlaybackAudio))
        .on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
          roomRef.current = null
          setRoom(null)
          if (reason === DisconnectReason.ROOM_DELETED) return setPhase('ended')
          // Other reasons (network, server closing) — ask whether the meeting itself is over.
          setPhase('left')
          if (isGuest && reason === DisconnectReason.PARTICIPANT_REMOVED) return setLoadError('The organiser removed you from this meeting.')
          if (isGuest) return void loadGuest()
          void api
            .get<{ meeting: MeetingDetail }>(`/meetings/${encodeURIComponent(id)}`)
            .then(({ data }) => (setMeeting(data.meeting), data.meeting.status === 'ENDED' && setPhase('ended')))
            .catch(() => {})
        })
      preview?.stop()
      await room.connect(data.url, data.token)
      setTicket(data)
      setRoom(room)
      setPhase('in')
      await room.localParticipant.setMicrophoneEnabled(micOn).catch(() => {
        setMicOn(false)
        toast.error('Microphone not available. Check the browser’s permission.')
      })
      await room.localParticipant.setCameraEnabled(camOn).catch(() => setCamOn(false))
      setNeedsAudio(!room.canPlaybackAudio)
      bump()
    } catch (err) {
      void roomRef.current?.disconnect()
      roomRef.current = null
      setPhase('lobby')
      toast.error(apiErrorMessage(err, 'Could not join the room.'))
    }
  }

  /** Rings the people who aren't here yet, again. */
  const ringOthers = async () => {
    setRinging(true)
    try {
      const { data } = await api.post<{ ringing: { name: string }[]; notRung: { name: string }[] }>(`/meetings/${encodeURIComponent(id)}/ring`)
      const names = (list: { name: string }[]) => list.map((p) => p.name.split(' ')[0]).slice(0, 4).join(', ') + (list.length > 4 ? ` +${list.length - 4}` : '')
      if (!data.ringing.length && !data.notRung.length) toast('Everyone has already joined.')
      else toast([data.ringing.length ? `Ringing ${names(data.ringing)}` : '', data.notRung.length ? `${names(data.notRung)} ${data.notRung.length === 1 ? 'is' : 'are'} busy, so it doesn’t ring there` : ''].filter(Boolean).join('. '))
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Couldn’t ring them.'))
    } finally {
      setRinging(false)
    }
  }

  // Answered a call: join as soon as the meeting is loaded, once. The address is cleaned so a
  // reload shows the lobby instead of walking back in.
  const autoJoined = useRef(false)
  useEffect(() => {
    if (!joinNow || !meeting || autoJoined.current) return
    autoJoined.current = true
    setParams({}, { replace: true })
    if (meeting.canJoin)
      void join().then(() => {
        if (ringOnJoin.current && roomRef.current) void ringOthers()
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the meeting first loads
  }, [joinNow, meeting])

  const toggleMic = async () => {
    const room = roomRef.current
    if (!room) return setMicOn((v) => !v)
    try {
      await room.localParticipant.setMicrophoneEnabled(!micOn)
      setMicOn(!micOn)
    } catch {
      toast.error('Microphone not available.')
    }
  }
  const toggleCam = async () => {
    const room = roomRef.current
    if (!room) return setCamOn((v) => !v)
    try {
      await room.localParticipant.setCameraEnabled(!camOn)
      setCamOn(!camOn)
    } catch {
      toast.error('Camera not available.')
    }
  }
  const toggleShare = async () => {
    const room = roomRef.current
    if (!room) return
    try {
      await room.localParticipant.setScreenShareEnabled(!room.localParticipant.isScreenShareEnabled)
      setVersion((v) => v + 1)
    } catch {
      // Cancelled in the browser's picker: nothing to say.
    }
  }
  const leave = () => {
    void roomRef.current?.disconnect()
    if (isGuest) setPhase('left')
    else navigate(meeting?.instant && ticket?.conversationId ? `/app/chat/${ticket.conversationId}` : `/app/meetings/${id}`)
  }
  const endForAll = async () => {
    try {
      await api.post(`/meetings/${encodeURIComponent(id)}/end`)
      // LiveKit closes the room; Disconnected(ROOM_DELETED) shows the ended screen.
      void roomRef.current?.disconnect()
      setPhase('ended')
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not end the meeting.'))
    }
  }

  // A call that's over takes you back to the chat it came from, like hanging up a phone.
  const callChatId = !isGuest && meeting?.instant ? ticket?.conversationId : undefined
  useEffect(() => {
    if (phase !== 'ended' || !callChatId) return
    toast('The call has ended')
    navigate(`/app/chat/${callChatId}`, { replace: true })
  }, [phase, callChatId, navigate])

  const participants: Participant[] = room ? [room.localParticipant, ...room.remoteParticipants.values()] : []
  const sharer = participants.find((p) => p.getTrackPublication(Track.Source.ScreenShare)?.track)
  const share = sharer?.getTrackPublication(Track.Source.ScreenShare)
  const audio = room
    ? [...room.remoteParticipants.values()].flatMap((p) => [p.getTrackPublication(Track.Source.Microphone), p.getTrackPublication(Track.Source.ScreenShareAudio)]).filter((x): x is NonNullable<typeof x> => !!x?.track)
    : []
  const cols = participants.length <= 1 ? 'grid-cols-1' : participants.length <= 4 ? 'grid-cols-1 sm:grid-cols-2' : participants.length <= 9 ? 'grid-cols-2 lg:grid-cols-3' : 'grid-cols-2 lg:grid-cols-4'
  const isCall = !!meeting?.instant
  const missing = meeting ? [meeting.organizer, ...meeting.attendees].filter((x) => !participants.some((p) => p.identity === x.userId)) : []
  const clock = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`

  // ── Before joining, after leaving, and when it can't be opened ───────────
  if (loadError || phase === 'left' || phase === 'ended' || phase === 'lobby' || phase === 'joining') {
    const blocked = info && !info.canJoin && info.status !== 'LIVE'
    return (
      <div className="flex h-full items-center justify-center overflow-y-auto bg-[oklch(0.17_0.03_275)] p-4 text-white">
        <div className="w-full max-w-xl">
          {isGuest ? (
            <p className="mb-4 text-sm text-white/60">{guest ? `${guest.company} · invited by ${guest.organizer}` : 'Skedula'}</p>
          ) : (
            <Link to={`/app/meetings/${id}`} className="mb-4 inline-flex items-center gap-1 text-sm text-white/60 hover:text-white">
              <ArrowLeft className="size-4" /> Meeting
            </Link>
          )}
          {loadError ? (
            <p className="rounded-2xl bg-white/[0.06] p-6 text-center">{loadError}</p>
          ) : phase === 'left' || phase === 'ended' ? (
            <div className="rounded-2xl bg-white/[0.06] p-8 text-center ring-1 ring-white/10">
              <h1 className="font-heading text-2xl">{phase === 'ended' ? (isCall ? 'The call has ended' : 'The meeting has ended') : isCall ? 'You left the call' : 'You left the meeting'}</h1>
              <p className="mt-2 text-sm text-white/60">
                {phase === 'ended' ? (isGuest ? 'Thanks for joining.' : 'Its chat stays open for anything that comes up afterwards.') : 'You can rejoin while it’s still going.'}
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {phase === 'left' && <Button onClick={() => setPhase('lobby')}>Rejoin</Button>}
                {ticket?.conversationId && (
                  <Button variant="secondary" className="bg-white/15 text-white hover:bg-white/25" nativeButton={false} render={<Link to={`/app/chat/${ticket.conversationId}`} />}>
                    <MessageSquare /> Open the chat
                  </Button>
                )}
                {!isGuest && (
                  <Button variant="ghost" className="text-white hover:bg-white/10 hover:text-white" nativeButton={false} render={<Link to="/app/meetings" />}>
                    All meetings
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-2xl bg-white/[0.06] ring-1 ring-white/10">
                {camOn && preview ? <video ref={previewRef} muted playsInline className="size-full -scale-x-100 object-cover" /> : <Face name={myName} avatarUrl={isGuest ? null : (me?.user.avatarUrl ?? null)} big />}
                <div className="absolute inset-x-0 bottom-3 flex justify-center gap-3">
                  <ControlButton label={micOn ? 'Mute microphone' : 'Unmute microphone'} active={micOn} onClick={toggleMic}>
                    {micOn ? <Mic /> : <MicOff />}
                  </ControlButton>
                  <ControlButton label={camOn ? 'Turn camera off' : 'Turn camera on'} active={camOn} onClick={toggleCam}>
                    {camOn ? <Video /> : <VideoOff />}
                  </ControlButton>
                </div>
              </div>
              <div className="mt-5 flex flex-wrap items-center gap-4">
                <div className="min-w-0 flex-1">
                  <h1 className="truncate font-heading text-2xl">{info?.title ?? 'Meeting'}</h1>
                  {isGuest && guest && <p className="text-sm text-white/80">Joining as {guest.guestName} (guest)</p>}
                  <p className="text-sm text-white/60" aria-live="polite">
                    {blocked ? info?.reason : info?.status === 'LIVE' ? 'People are already in the room.' : 'You’ll be the first one in. The others are told it has started.'}
                  </p>
                </div>
                <Button size="lg" disabled={!info || !!blocked || phase === 'joining'} onClick={join}>
                  {phase === 'joining' ? 'Joining…' : 'Join now'}
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
    )
  }

  // ── In the room ──────────────────────────────────────────────────────────
  return (
    <div className="relative flex h-full min-h-0 bg-[oklch(0.17_0.03_275)] text-white">
      <section className="flex min-w-0 flex-1 flex-col" aria-label="Video">
        <header className="flex h-14 shrink-0 items-center gap-3 px-4">
          <b className="min-w-0 truncate">{ticket?.title ?? info?.title}</b>
          <span className="rounded-md bg-mint/20 px-2 py-0.5 text-2xs font-semibold text-mint">● Live</span>
          <span className="text-sm text-white/60 tabular-nums" aria-label="Time in the room">
            {clock}
          </span>
          {needsAudio && (
            <Button size="sm" className="ml-auto" onClick={() => void room?.startAudio()}>
              <Volume2 /> Turn on sound
            </Button>
          )}
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-4">
          {share && sharer ? (
            <div className="flex h-full flex-col gap-3 lg:flex-row">
              <div className="relative min-h-0 flex-1 overflow-hidden rounded-2xl bg-black ring-1 ring-white/10">
                <TrackVideo pub={share} fit="contain" />
                <span className="absolute top-2 left-2 rounded-lg bg-black/60 px-2 py-1 text-xs">{sharer.isLocal ? 'You are presenting' : `${sharer.name} is presenting`}</span>
              </div>
              <div className="grid shrink-0 grid-cols-2 gap-3 lg:w-56 lg:grid-cols-1 lg:overflow-y-auto">
                {participants.map((p) => (
                  <Tile key={p.identity} p={p} speaking={speakers.has(p.identity)} />
                ))}
              </div>
            </div>
          ) : (
            <div className={cn('mx-auto grid max-w-6xl content-center gap-3', cols, participants.length > 1 ? 'min-h-full' : 'h-full')}>
              {participants.map((p) => (
                <Tile key={p.identity} p={p} speaking={speakers.has(p.identity)} />
              ))}
            </div>
          )}
          {participants.length === 1 && (
            <div className="flex flex-wrap items-center justify-center gap-3 pb-2 text-sm text-white/70">
              <p aria-live="polite">{isCall ? `Waiting for ${missing.slice(0, 3).map((x) => x.name.split(' ')[0]).join(', ') || 'the others'}${missing.length > 3 ? ` and ${missing.length - 3} more` : ''} to answer…` : 'You’re the only one here. The others have been told the meeting started.'}</p>
              {!isGuest && missing.length > 0 && (
                <Button size="sm" variant="secondary" className="bg-white/15 text-white hover:bg-white/25" disabled={ringing} onClick={ringOthers}>
                  <BellRing /> {isCall ? 'Ring again' : 'Call them in'}
                </Button>
              )}
            </div>
          )}
        </div>

        <footer className="flex shrink-0 flex-wrap items-center justify-center gap-3 px-4 py-4">
          <ControlButton label={micOn ? 'Mute microphone' : 'Unmute microphone'} active={micOn} onClick={toggleMic}>
            {micOn ? <Mic /> : <MicOff />}
          </ControlButton>
          <ControlButton label={camOn ? 'Turn camera off' : 'Turn camera on'} active={camOn} onClick={toggleCam}>
            {camOn ? <Video /> : <VideoOff />}
          </ControlButton>
          {canShareScreen && (
            <ControlButton label={room?.localParticipant.isScreenShareEnabled ? 'Stop presenting' : 'Present your screen'} active={!room?.localParticipant.isScreenShareEnabled} onClick={toggleShare}>
              {room?.localParticipant.isScreenShareEnabled ? <ScreenShareOff /> : <MonitorUp />}
            </ControlButton>
          )}
          {!isGuest && (
            <ControlButton label={panel === 'chat' ? 'Hide chat' : 'Show chat'} active={panel !== 'chat'} onClick={() => setPanel((v) => (v === 'chat' ? null : 'chat'))}>
              <MessageSquare />
            </ControlButton>
          )}
          {!isGuest && (
            <ControlButton label={panel === 'pimon' ? 'Hide Pimon' : 'Ask Pimon'} active={panel !== 'pimon'} onClick={() => setPanel((v) => (v === 'pimon' ? null : 'pimon'))}>
              <Sparkles />
            </ControlButton>
          )}
          <ControlButton label={panel === 'people' ? 'Hide people' : `People (${participants.length})`} active={panel !== 'people'} onClick={() => setPanel((v) => (v === 'people' ? null : 'people'))}>
            <Users />
          </ControlButton>
          <ControlButton label="Leave" danger onClick={leave}>
            <PhoneOff />
          </ControlButton>
          {!isGuest && meeting?.isOrganizer && (
            <Button size="sm" className="bg-destructive text-white hover:bg-destructive/90" onClick={endForAll}>
              End for everyone
            </Button>
          )}
        </footer>
        {audio.map((pub) => (
          <TrackAudio key={pub.trackSid} pub={pub} />
        ))}
      </section>

      {panel && (
        <aside className="absolute inset-0 z-20 flex flex-col bg-background text-foreground lg:static lg:w-96 lg:border-l lg:border-border" aria-label={panel === 'chat' ? 'Meeting chat' : panel === 'pimon' ? 'Ask Pimon' : panel === 'docs' ? 'Meeting documents' : 'People in the room'}>
          <div className="flex h-14 shrink-0 items-center gap-1 border-b border-border px-3">
            {!isGuest && (
              <>
                <Button size="sm" variant={panel === 'chat' ? 'secondary' : 'ghost'} onClick={() => setPanel('chat')}>
                  Chat
                </Button>
                <Button size="sm" variant={panel === 'pimon' ? 'secondary' : 'ghost'} onClick={() => setPanel('pimon')}>
                  Pimon
                </Button>
                <Button size="sm" variant={panel === 'docs' ? 'secondary' : 'ghost'} aria-label="Documents" onClick={() => setPanel('docs')}>
                  <FileText />
                </Button>
              </>
            )}
            <Button size="sm" variant={panel === 'people' ? 'secondary' : 'ghost'} onClick={() => setPanel('people')}>
              People {participants.length}
            </Button>
            <Button size="icon" variant="ghost" className="ml-auto" aria-label="Close panel" onClick={() => setPanel(null)}>
              <X />
            </Button>
          </div>
          {panel === 'chat' && ticket?.conversationId ? (
            <RoomChat conversationId={ticket.conversationId} guests={meeting?.guests.length ?? 0} />
          ) : panel === 'pimon' && !isGuest ? (
            <AskPimon meetingId={id} compact className="flex-1" />
          ) : panel === 'docs' && !isGuest ? (
            <div className="overflow-y-auto p-3">
              <MeetingDocuments meetingId={id} canAdd />
            </div>
          ) : (
            <ul className="space-y-1 overflow-y-auto p-3">
              {participants.map((p) => (
                <li key={p.identity} className="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white" style={{ background: avatarColor(p.name || '?') }}>
                    {initials(p.name || '?')}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {p.name}
                    {p.isLocal && ' (you)'}
                  </span>
                  {p.getTrackPublication(Track.Source.Microphone)?.isMuted !== false && <MicOff className="size-4 text-muted-foreground" aria-label="Muted" />}
                </li>
              ))}
              {meeting && (
                <li className="space-y-2 px-2 pt-3 text-xs text-muted-foreground">
                  <p>
                    Invited, not here:{' '}
                    {[...missing.map((x) => x.name), ...meeting.guests.filter((g) => !participants.some((p) => p.identity === `guest:${g.id}`)).map((g) => `${g.name} (guest)`)].join(', ') || 'nobody'}
                  </p>
                  {missing.length > 0 && (
                    <Button size="sm" variant="outline" disabled={ringing} onClick={ringOthers}>
                      <BellRing /> Ring them
                    </Button>
                  )}
                </li>
              )}
            </ul>
          )}
        </aside>
      )}
    </div>
  )
}
