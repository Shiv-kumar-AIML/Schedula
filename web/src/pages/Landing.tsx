import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  CalendarCheck,
  CalendarSearch,
  FileText,
  Lock,
  MessageSquareText,
  MessagesSquare,
  ShieldCheck,
  Sparkles,
  Users,
  Video,
  type LucideIcon,
} from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { usePageTitle } from '@/hooks/usePageTitle'
import { Button } from '@/components/ui/button'
import LazyOrb from '@/components/pimon/orb/LazyOrb'
import type { PimonMood } from '@/components/pimon/orb/moods'
import HeroDemo from '@/components/landing/HeroDemo'
import ConfirmCard from '@/components/landing/ConfirmCard'
import Wordmark from '@/components/shared/Wordmark'
import ThemeToggle from '@/components/shared/ThemeToggle'

const YEAR = new Date().getFullYear()

// What Skedula does today and next — only what's built or on the roadmap (docs/11_ROADMAP.md).
const FEATURES: { title: string; body: string; icon: LucideIcon; tile: string; status?: string }[] = [
  { title: 'Team chat', body: 'Every team gets its own channel. Message anyone directly, start groups and share files.', icon: MessagesSquare, tile: 'tile-1' },
  { title: 'Pimon scheduling', body: 'Ask in plain words. Pimon checks everyone’s Google or Microsoft calendar and finds the time.', icon: CalendarSearch, tile: 'tile-2' },
  { title: 'Meeting room', body: 'Meet in Skedula’s own video room with the meeting’s documents at hand.', icon: Video, tile: 'tile-3', status: 'Coming soon' },
  { title: 'Answers from your docs', body: 'Ask Pimon in the meeting and it answers from the attached documents, with the source.', icon: FileText, tile: 'tile-4', status: 'Coming soon' },
]

const STEPS: { title: string; body: string; icon: LucideIcon }[] = [
  { title: 'Ask in plain words', body: 'Type it the way you would say it to a colleague. Names, teams, “kal 3 baje” all work.', icon: MessageSquareText },
  { title: 'Pimon does the legwork', body: 'It finds the right people, checks every calendar and drafts the agenda while you watch.', icon: CalendarSearch },
  { title: 'You give the OK', body: 'Nothing is booked or sent until you confirm. One click and it’s on everyone’s calendar.', icon: ShieldCheck },
]

const TRUST: { label: string; icon: LucideIcon }[] = [
  { label: 'Google & Microsoft calendars', icon: CalendarCheck },
  { label: 'Only your company’s domain can join', icon: Lock },
  { label: 'Nothing sent without your OK', icon: ShieldCheck },
]

export default function Landing() {
  const { me } = useAuth()
  const [mood, setMood] = useState<PimonMood>('idle')
  const [booked, setBooked] = useState(false)
  usePageTitle(null)
  const primary = me ? { to: '/app', label: 'Open workspace' } : { to: '/sign-up', label: 'Create your workspace' }

  return (
    <div className="relative overflow-x-clip">
      <header className="sticky top-0 z-30 border-b border-edge bg-background">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Wordmark />
          <nav className="flex items-center gap-2" aria-label="Account">
            <ThemeToggle />
            {!me && (
              <Button variant="ghost" className="hidden sm:inline-flex" nativeButton={false} render={<Link to="/sign-in" />}>
                Sign in
              </Button>
            )}
            <Button nativeButton={false} render={<Link to={primary.to} />}>
              {me ? 'Open workspace' : 'Get started'}
            </Button>
          </nav>
        </div>
      </header>

      <main>
        {/* Hero: the orb and a live request are the page's one big moment. */}
        <section className="relative">
          {/* Soft pastel clouds behind the hero, like the portfolio's background. */}
          <div aria-hidden className="landing-blobs pointer-events-none absolute inset-0 -z-10 overflow-hidden">
            <i /><i /><i /><i />
          </div>
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 pt-10 pb-20 sm:px-6 lg:grid-cols-[1fr_1.05fr] lg:gap-8 lg:pt-16 lg:pb-24">
          <div className="max-w-xl">
            <p className="inline-flex items-center gap-2 rounded-full border-[1.5px] border-edge bg-brand-soft px-3 py-1 text-xs font-bold text-brand-text shadow-[0_2px_0_var(--pop)]">
              <Sparkles className="size-3.5" />
              Meet Pimon, your AI scheduling assistant
            </p>
            <h1 className="mt-6 text-[2.6rem] leading-[1.02] sm:text-6xl lg:text-[4.2rem]">
              Say what you need.{' '}
              <span className="text-extrude">Pimon</span> gets it on
              the calendar.
            </h1>
            <p className="mt-6 max-w-md text-lg leading-relaxed text-muted-foreground">
              Team chat, shared files and meetings in one place. Pimon checks everyone’s calendar, finds the time that works and asks before anything is sent.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button size="lg" className="h-12 px-5 text-[15px]" nativeButton={false} render={<Link to={primary.to} />}>
                {primary.label} <ArrowRight />
              </Button>
              {!me && (
                <Button size="lg" variant="outline" className="h-12 px-5 text-[15px]" nativeButton={false} render={<Link to="/sign-in" />}>
                  Sign in
                </Button>
              )}
            </div>
            <ul className="mt-8 flex flex-wrap gap-x-5 gap-y-2 text-sm font-medium text-muted-foreground">
              {TRUST.map((t) => (
                <li key={t.label} className="flex items-center gap-1.5">
                  <t.icon className="size-4 text-mint" /> {t.label}
                </li>
              ))}
            </ul>
          </div>

          <div className="relative mx-auto w-full max-w-[36rem]">
            <LazyOrb mood={mood} ring className="mx-auto aspect-[4/3] w-full" />
            <div className="relative -mt-[6%]">
              <HeroDemo onMoodChange={setMood} />
            </div>
          </div>
          </div>
        </section>

        <section className="border-t border-edge bg-card">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 lg:py-24">
            <p className="text-xs font-bold tracking-wider text-brand-text uppercase">Everything your team needs</p>
            <h2 className="mt-2 max-w-xl text-3xl font-extrabold tracking-tight sm:text-4xl">One place to talk, plan and meet</h2>
            <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {FEATURES.map((f) => (
                <article key={f.title} className={`${f.tile} bento flex flex-col p-5`}>
                  <div className="flex items-center justify-between">
                    <span className="flex size-11 items-center justify-center rounded-xl border-[1.5px] border-edge bg-card">
                      <f.icon className="size-5 text-brand-text" />
                    </span>
                    {f.status && <span className="rounded-full border-[1.5px] border-edge bg-card px-2 py-0.5 text-[11px] font-bold">{f.status}</span>}
                  </div>
                  <h3 className="mt-5 text-lg font-bold">{f.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{f.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="border-t border-edge">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 lg:py-24">
            <h2 className="max-w-xl text-3xl font-extrabold tracking-tight sm:text-4xl">From one sentence to a booked meeting</h2>
            <ol className="mt-10 grid gap-5 md:grid-cols-3">
              {STEPS.map((step, i) => (
                <li key={step.title} className="bento flex flex-col bg-card p-6">
                  <div className="flex items-center justify-between">
                    <span className="flex size-11 items-center justify-center rounded-xl border-[1.5px] border-edge bg-brand text-primary-foreground shadow-[0_2px_0_var(--pop)]">
                      <step.icon className="size-5" />
                    </span>
                    <span className="font-heading text-3xl font-extrabold text-muted-foreground/40 tabular-nums">0{i + 1}</span>
                  </div>
                  <h3 className="mt-6 text-lg font-bold">{step.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="border-t border-edge bg-card">
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-20 sm:px-6 lg:grid-cols-2 lg:py-24">
            <div className="max-w-md">
              <p className="text-xs font-bold tracking-wider text-brand-text uppercase">You stay in control</p>
              <h2 className="mt-2 text-3xl font-extrabold tracking-tight sm:text-4xl">Nothing goes out until you say so</h2>
              <p className="mt-4 text-muted-foreground">
                Pimon can look things up on its own. Booking a meeting, sending invites or changing anything waits for your OK, and it tells you exactly what will happen
                first.
              </p>
            </div>
            <ConfirmCard
              className="mx-auto w-full max-w-sm"
              title="Design review with the Dev team"
              when="Friday, 11:00 – 11:45 am"
              attendees="6 people · Skedula meeting room"
              confirmLabel="Book it"
              confirmedText="Booked. Everyone has the invite."
              confirmed={booked}
              onConfirm={() => setBooked(true)}
            />
          </div>
        </section>

        <section className="border-t border-edge px-4 py-20 sm:px-6 lg:py-24">
          <div className="bento relative mx-auto max-w-6xl overflow-hidden bg-brand px-6 py-12 text-primary-foreground sm:px-12">
            <Users aria-hidden className="pointer-events-none absolute -right-6 -bottom-8 size-48 opacity-10" />
            <div className="relative flex flex-col items-start gap-6 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h2 className="max-w-xl text-3xl font-extrabold tracking-tight sm:text-4xl">Give Pimon your next meeting to set up.</h2>
                <p className="mt-3 max-w-md text-primary-foreground/80">Sign in with your work Google or Microsoft account and invite your team in a minute.</p>
              </div>
              <Button size="lg" variant="outline" className="h-12 shrink-0 px-5 text-[15px]" nativeButton={false} render={<Link to={primary.to} />}>
                {primary.label} <ArrowRight />
              </Button>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-edge bg-card">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-6 text-sm text-muted-foreground sm:px-6">
          <Wordmark small />
          <span>© {YEAR} Skedula</span>
        </div>
      </footer>
    </div>
  )
}
