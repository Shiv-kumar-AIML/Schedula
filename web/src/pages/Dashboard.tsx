import { useEffect, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowRight, CalendarDays, MessagesSquare, Plus, Users } from 'lucide-react'
import api from '@/lib/api'
import { useAuth } from '@/contexts/AuthContext'
import { MANAGER_ROLES } from '@/types/auth'
import { usePageTitle } from '@/hooks/usePageTitle'
import { usePimonStore } from '@/store/usePimonStore'
import { useChatStore } from '@/store/useChatStore'
import { conversationTitle, firstName, listTime } from '@/lib/chatFormat'
import type { TeamSummary } from '@/types/team'
import type { CalendarEvent, EventsResult } from '@/types/calendar'
import { todayIn } from '@/lib/zonedDate'
import { timeText } from '@/components/calendar/eventKinds'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import Composer from '@/components/pimon/Composer'
import LazyOrb from '@/components/pimon/orb/LazyOrb'
import { ConversationAvatar, TeamGlyph } from '@/components/chat/ChatAvatar'
import { PIMON_SUGGESTIONS } from '@/lib/pimon'
import FirstWeekCard from '@/components/home/FirstWeekCard'
import CompanySetupCard from '@/components/home/CompanySetupCard'
import TasksCard from '@/components/home/TasksCard'
import AnniversaryCard from '@/components/home/AnniversaryCard'
import JoiningDatePrompt from '@/components/home/JoiningDatePrompt'

const greeting = () => {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

const today = () => new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })

function BlockTitle({ icon: Icon, title, extra }: { icon: typeof Users; title: string; extra?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center gap-2">
      <Icon className="size-4" />
      <h2 className="flex-1 text-xs font-bold tracking-wider uppercase">{title}</h2>
      {extra}
    </div>
  )
}

function UnreadBlock() {
  const conversations = useChatStore((s) => s.conversations)
  const loaded = useChatStore((s) => s.listLoaded)
  const myId = useChatStore((s) => s.myId)
  const unread = conversations.filter((c) => c.unreadCount > 0)
  const shown = (unread.length ? unread : conversations).slice(0, 4)
  const total = unread.reduce((n, c) => n + c.unreadCount, 0)

  return (
    <section className="tile-2 bento flex flex-col p-4" aria-label="Unread chats">
      <BlockTitle
        icon={MessagesSquare}
        title={unread.length ? 'Unread' : 'Recent chats'}
        extra={total > 0 && <span className="rounded-full bg-brand px-2 text-[11px] leading-5 font-bold text-primary-foreground tabular-nums">{total}</span>}
      />
      {!loaded ? (
        <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10 bg-background/60" />)}</div>
      ) : shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">No chats yet. Every team you join has its own channel.</p>
      ) : (
        <ul className="-mx-1.5 space-y-0.5">
          {shown.map((c) => {
            const who = c.lastMessageAuthor ? (c.lastMessageAuthor.userId === myId ? 'You: ' : c.kind === 'DIRECT' ? '' : `${firstName(c.lastMessageAuthor.name)}: `) : ''
            return (
              <li key={c.id}>
                <Link to={`/app/chat/${c.id}`} className="flex items-center gap-3 rounded-lg p-1.5 hover:bg-background/60">
                  <ConversationAvatar conversation={c} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate text-sm font-bold">{conversationTitle(c)}</span>
                      {c.lastMessageAt && <span className="shrink-0 text-[11px] text-muted-foreground">{listTime(c.lastMessageAt)}</span>}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">{c.lastMessagePreview ? `${who}${c.lastMessagePreview}` : 'No messages yet'}</span>
                  </span>
                  {c.unreadCount > 0 && (
                    <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1.5 text-[11px] font-bold text-primary-foreground tabular-nums">{c.unreadCount}</span>
                  )}
                </Link>
              </li>
            )
          })}
        </ul>
      )}
      <Button variant="outline" size="sm" className="mt-auto self-start" nativeButton={false} render={<Link to="/app/chat" />}>
        Open chat <ArrowRight />
      </Button>
    </section>
  )
}

// Today's events: your own calendar plus what's on Skedula's (GET /calendar/events). Nothing
// invented — with no calendar and no entries it says what will appear.
function TodayBlock({ timeZone }: { timeZone: string }) {
  const [result, setResult] = useState<(EventsResult & { loadedAt: number }) | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const day = todayIn(timeZone)
    api
      .get<EventsResult>('/calendar/events', { params: { from: day, to: day } })
      .then(({ data }) => setResult({ ...data, loadedAt: Date.now() }))
      .catch(() => setFailed(true))
  }, [timeZone])

  // "Now" and "left today" as of when the list loaded (Home is reloaded often enough).
  const now = result?.loadedAt ?? 0
  const events = (result?.events ?? [])
    .filter((e) => e.allDay || new Date(e.end).getTime() > now)
    .sort((a, b) => (a.allDay === b.allDay ? a.start.localeCompare(b.start) : a.allDay ? -1 : 1))
  const zone = result?.timeZone ?? timeZone
  const isNow = (e: CalendarEvent) => !e.allDay && new Date(e.start).getTime() <= now && new Date(e.end).getTime() > now

  return (
    <section className="tile-1 bento flex flex-col p-4 md:col-span-2 lg:col-span-1" aria-label="Today">
      <BlockTitle
        icon={CalendarDays}
        title="Today"
        extra={result && events.length > 0 && <span className="text-xs font-semibold text-muted-foreground">{events.length} {events.length === 1 ? 'event' : 'events'} left</span>}
      />
      {!result && !failed ? (
        <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-14 bg-background/60" />)}</div>
      ) : events.length > 0 ? (
        <ul className="space-y-2">
          {events.slice(0, 4).map((e) => (
            <li key={e.id} className="panel p-3">
              <div className="flex items-start gap-2">
                <p className="min-w-0 flex-1 truncate text-sm font-bold">{e.title || 'Busy'}</p>
                {isNow(e) && <span className="shrink-0 rounded-full bg-mint/15 px-2 text-[11px] leading-5 font-bold text-mint">Now</span>}
              </div>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                {timeText(e, zone)}
                {e.location && ` · ${e.location}`}
              </p>
              {e.joinUrl && (
                <Button size="sm" className="mt-2" nativeButton={false} render={<a href={e.joinUrl} target="_blank" rel="noopener noreferrer" />}>
                  Join
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <>
          <p className="font-heading text-xl font-extrabold tracking-tight">{failed ? 'Couldn’t load today' : 'Nothing else today'}</p>
          <p className="mt-2 max-w-sm text-sm text-muted-foreground">
            {failed
              ? 'Your calendar didn’t answer just now. Open the calendar to try again.'
              : result?.status === 'connected'
                ? 'Your calendar is clear for the rest of the day.'
                : 'Connect Google or Microsoft on the Calendar page and your meetings show up here. Busy time you add in Skedula shows up too.'}
          </p>
        </>
      )}
      <div className="mt-auto flex flex-wrap gap-2 pt-4">
        <Button variant="outline" size="sm" nativeButton={false} render={<Link to="/app/calendar" />}>
          Calendar <ArrowRight />
        </Button>
        <Button size="sm" nativeButton={false} render={<Link to="/app/pimon" />}>
          Ask Pimon to find a time
        </Button>
      </div>
    </section>
  )
}

function TeamsBlock() {
  const { me } = useAuth()
  const canCreate = !!me?.role && MANAGER_ROLES.includes(me.role)
  const [teams, setTeams] = useState<TeamSummary[] | null>(null)
  useEffect(() => {
    api
      .get<{ teams: TeamSummary[] }>('/teams?mine=true')
      .then(({ data }) => setTeams(data.teams))
      .catch(() => setTeams([]))
  }, [])

  return (
    <section className="tile-3 bento flex flex-col p-4" aria-label="Your teams">
      <BlockTitle icon={Users} title="Your teams" extra={teams && <span className="text-xs font-semibold text-muted-foreground">{teams.length}</span>} />
      {teams === null ? (
        <div className="space-y-2">{[0, 1].map((i) => <Skeleton key={i} className="h-10 bg-background/60" />)}</div>
      ) : teams.length === 0 ? (
        <p className="text-sm text-muted-foreground">{canCreate ? 'You’re not in a team yet. Start one for the people you work with most.' : 'You’re not in a team yet. Your manager or HR adds you.'}</p>
      ) : (
        <ul className="-mx-1.5 space-y-0.5">
          {teams.slice(0, 4).map((t) => (
            <li key={t.id}>
              <Link to={`/app/teams/${t.id}`} className="flex items-center gap-3 rounded-lg p-1.5 hover:bg-background/60">
                <TeamGlyph seed={t.id} name={t.name} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold">{t.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {t.memberCount} {t.memberCount === 1 ? 'person' : 'people'}
                    {t.myRole === 'LEAD' && ' · you lead'}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {(teams?.length || canCreate) && (
        <Button variant="outline" size="sm" className="mt-auto self-start" nativeButton={false} render={<Link to="/app/teams" />}>
          {teams?.length ? 'All teams' : 'Create a team'} {teams?.length ? <ArrowRight /> : <Plus />}
        </Button>
      )}
    </section>
  )
}

export default function Dashboard() {
  const { me } = useAuth()
  const navigate = useNavigate()
  const { openConversation, send } = usePimonStore()
  const [draft, setDraft] = useState('')
  usePageTitle('Home')

  // Asking here starts a fresh conversation on the Pimon page.
  const ask = async (text: string) => {
    const message = text.trim()
    if (!message) return
    await openConversation(null)
    navigate('/app/pimon')
    void send(message)
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-sm font-medium text-muted-foreground">{today()}</p>
          <h1 className="mt-1 text-3xl md:text-4xl">
            {greeting()}, {me?.user.firstName} 👋
          </h1>
        </div>
      </header>

      {me?.workAnniversary && me.organization && <AnniversaryCard name={me.user.firstName} company={me.organization.name} years={me.workAnniversary.years} />}
      <CompanySetupCard />
      <JoiningDatePrompt />
      <FirstWeekCard onAskPimon={ask} />
      <TasksCard />

      {/* Ask Pimon: the main thing to do from Home. */}
      <section className="tile-4 bento grid items-center gap-4 p-4 md:grid-cols-[1fr_auto] md:p-5" aria-label="Ask Pimon">
        <div className="min-w-0">
          <p className="mb-3 text-sm font-semibold">Tell Pimon what you need done</p>
          <Composer value={draft} onChange={setDraft} onSubmit={() => ask(draft)} placeholder="Set up a meeting, check who’s free, ask about your team…" />
          <div className="mt-3 flex flex-wrap gap-2">
            {PIMON_SUGGESTIONS.map((s) => (
              <Button key={s} variant="outline" size="sm" onClick={() => ask(s)}>
                {s}
              </Button>
            ))}
          </div>
        </div>
        <LazyOrb mood={draft ? 'listening' : 'idle'} className="mx-auto hidden aspect-square w-44 md:block" />
      </section>

      <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-[1.25fr_1fr_1fr]">
        <TodayBlock timeZone={me?.user.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone} />
        <UnreadBlock />
        <TeamsBlock />
      </div>
    </div>
  )
}
