import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  CalendarCheck,
  Check,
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

const NAV = [
  { href: '#product', label: 'Product' },
  { href: '#how', label: 'How it works' },
  { href: '#control', label: 'Your OK first' },
]

export default function Landing() {
  const { me } = useAuth()
  const [booked, setBooked] = useState(false)
  usePageTitle(null)
  const primary = me ? { to: '/app', label: 'Open workspace' } : { to: '/sign-up', label: 'Create your workspace' }

  return (
    <div className="relative overflow-x-clip">
      <header className="sticky top-0 z-30 border-b border-edge bg-background/70 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center gap-7 px-4 py-3.5 sm:px-6">
          <Wordmark />
          <nav className="hidden items-center gap-6 text-sm font-semibold text-muted-foreground md:flex" aria-label="Sections">
            {NAV.map((n) => (
              <a key={n.href} href={n.href} className="rounded-md transition-colors hover:text-foreground">
                {n.label}
              </a>
            ))}
          </nav>
          <nav className="ml-auto flex items-center gap-2" aria-label="Account">
            <ThemeToggle />
            {!me && (
              <Button variant="outline" className="hidden sm:inline-flex" nativeButton={false} render={<Link to="/sign-in" />}>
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
        {/* Hero (design screen 01): the promise on the left, Pimon's confirm card on the right. */}
        <section className="mx-auto grid max-w-6xl items-center gap-12 px-4 pt-12 pb-16 sm:px-6 lg:grid-cols-[1.1fr_1fr] lg:gap-10 lg:pt-20 lg:pb-20">
          <div className="max-w-xl">
            <p className="inline-flex items-center gap-1.5 rounded-md bg-brand-soft px-3 py-1 text-xs font-semibold text-brand-text">
              <Sparkles className="size-3.5" />
              Meet Pimon, your scheduling teammate
            </p>
            <h1 className="mt-5 text-[2.6rem] leading-[1.02] tracking-[-0.035em] sm:text-6xl lg:text-[3.6rem]">
              From one sentence
              <br />
              to a <span className="text-extrude">booked meeting</span>.
            </h1>
            <p className="mt-5 max-w-md text-lg leading-relaxed text-muted-foreground">
              Ask in plain words. Pimon checks everyone’s Google or Microsoft calendar, finds the time that works and asks before anything is sent.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Button size="lg" className="h-12 px-5 text-[15px]" nativeButton={false} render={<Link to={primary.to} />}>
                {primary.label} <ArrowRight />
              </Button>
              <Button size="lg" variant="outline" className="h-12 px-5 text-[15px]" nativeButton={false} render={<a href="#how" />}>
                See how it works
              </Button>
            </div>
            <ul className="mt-7 flex flex-wrap gap-x-5 gap-y-2 text-[13px] font-semibold">
              {TRUST.map((t) => (
                <li key={t.label} className="flex items-center gap-1.5">
                  <Check className="size-4 text-mint" strokeWidth={2.5} /> {t.label}
                </li>
              ))}
            </ul>
          </div>

          <div className="mx-auto w-full max-w-[32rem]">
            <HeroDemo />
          </div>
        </section>

        <section id="product" className="scroll-mt-20">
          <div className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
            <p className="text-center text-[11px] font-semibold tracking-[0.07em] text-muted-foreground uppercase">Everything your team needs</p>
            <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {FEATURES.map((f) => (
                <article key={f.title} className={`${f.tile} bento flex flex-col p-5`}>
                  <div className="flex items-center justify-between">
                    <f.icon className="size-5 text-brand-text" />
                    {f.status && <span className="rounded-md bg-rose/15 px-2 py-0.5 text-[11px] font-semibold text-rose-text">{f.status}</span>}
                  </div>
                  <h3 className="mt-4 font-semibold">{f.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{f.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="how" className="scroll-mt-20 border-t border-edge">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 lg:py-24">
            <p className="text-xs font-semibold tracking-wider text-brand-text uppercase">How it works</p>
            <h2 className="mt-2 max-w-xl text-3xl font-bold tracking-tight sm:text-4xl">Ask, watch, confirm</h2>
            <ol className="mt-10 grid gap-5 md:grid-cols-3">
              {STEPS.map((step, i) => (
                <li key={step.title} className="bento flex flex-col p-6">
                  <div className="flex items-center justify-between">
                    <span className="flex size-11 items-center justify-center rounded-xl bg-brand-gradient text-primary-foreground shadow-[0_8px_20px_-8px_var(--glow)]">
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

        <section id="control" className="scroll-mt-20 border-t border-edge">
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-20 sm:px-6 lg:grid-cols-2 lg:py-24">
            <div className="max-w-md">
              <p className="text-xs font-bold tracking-wider text-brand-text uppercase">You stay in control</p>
              <h2 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">Nothing goes out until you say so</h2>
              <p className="mt-4 text-muted-foreground">
                Pimon can look things up on its own. Booking a meeting, sending invites or changing anything waits for your OK, and it tells you exactly what will happen
                first.
              </p>
            </div>
            <ConfirmCard
              className="mx-auto w-full max-w-sm"
              title="Design review with the Dev team"
              when="Friday · 11:00 to 11:45 AM"
              people={['SK', 'PS', 'RV']}
              attendees="6 people · all free"
              confirmLabel="Book it"
              confirmedText="Booked. Everyone has the invite."
              confirmed={booked}
              onConfirm={() => setBooked(true)}
            />
          </div>
        </section>

        <section className="border-t border-edge px-4 py-20 sm:px-6 lg:py-24">
          <div className="relative mx-auto max-w-6xl overflow-hidden rounded-2xl bg-brand-gradient px-6 py-12 text-primary-foreground shadow-[0_30px_60px_-30px_var(--glow)] sm:px-12">
            <Users aria-hidden className="pointer-events-none absolute -right-6 -bottom-8 size-48 opacity-10" />
            <div className="relative flex flex-col items-start gap-6 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h2 className="max-w-xl text-3xl font-bold tracking-tight sm:text-4xl">Give Pimon your next meeting to set up.</h2>
                <p className="mt-3 max-w-md text-primary-foreground/80">Sign in with your work Google or Microsoft account and invite your team in a minute.</p>
              </div>
              <Button size="lg" variant="outline" className="h-12 shrink-0 border-white/30 bg-white/15 px-5 text-[15px] text-white hover:bg-white/25" nativeButton={false} render={<Link to={primary.to} />}>
                {primary.label} <ArrowRight />
              </Button>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-edge">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-6 text-sm text-muted-foreground sm:px-6">
          <Wordmark small />
          <span>© {YEAR} Skedula</span>
        </div>
      </footer>
    </div>
  )
}
