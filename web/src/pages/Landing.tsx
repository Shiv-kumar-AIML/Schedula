import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import LazyOrb from '@/components/pimon/orb/LazyOrb'
import type { PimonMood } from '@/components/pimon/orb/moods'
import HeroDemo from '@/components/landing/HeroDemo'
import ConfirmCard from '@/components/landing/ConfirmCard'
import Wordmark from '@/components/shared/Wordmark'

const YEAR = new Date().getFullYear()

const INTEGRATIONS = [
  { name: 'Google Calendar', does: 'Reads availability across your team and books the slot that fits.' },
  { name: 'Gmail', does: 'Finds the thread you mean, sums it up and drafts the reply.' },
  { name: 'Google Meet', does: 'Adds a Meet link to every meeting it schedules.' },
  { name: 'Outlook', does: 'Works with Microsoft mail and calendars the same way.' },
  { name: 'Microsoft Teams', does: 'Creates Teams meetings for people who live there.' },
]

export default function Landing() {
  const { me } = useAuth()
  const [mood, setMood] = useState<PimonMood>('idle')
  const [replySent, setReplySent] = useState(false)

  return (
    <div className="relative overflow-x-clip">
      {/* Ambient light: one cool wash top-right, one warm low-left, both very faint. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute -top-40 right-[-10%] h-[42rem] w-[42rem] rounded-full bg-electric/15 blur-[140px]" />
        <div className="absolute top-[28rem] left-[-15%] h-[30rem] w-[30rem] rounded-full bg-ember/[0.07] blur-[140px]" />
      </div>

      <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-5 sm:px-6">
        <Wordmark />
        <nav className="flex items-center gap-2">
          {me ? (
            <Link to="/app" className={cn(buttonVariants({ size: 'lg' }), 'px-4')}>
              Open workspace
            </Link>
          ) : (
            <>
              <Link to="/sign-in" className={cn(buttonVariants({ variant: 'ghost', size: 'lg' }), 'px-3')}>
                Sign in
              </Link>
              <Link to="/sign-up" className={cn(buttonVariants({ size: 'lg' }), 'px-4')}>
                Create workspace
              </Link>
            </>
          )}
        </nav>
      </header>

      <main>
        {/* Hero: the orb and a live request are the page's one big moment. */}
        <section className="mx-auto grid max-w-6xl items-center gap-10 px-4 pt-8 pb-20 sm:px-6 lg:grid-cols-[1fr_1.05fr] lg:gap-6 lg:pt-14 lg:pb-28">
          <div className="max-w-xl">
            <h1 className="text-[2.75rem] leading-[0.98] font-semibold tracking-[-0.035em] sm:text-6xl lg:text-[4.6rem]">
              Say what you need. Pimon gets it on the calendar.
            </h1>
            <p className="mt-6 max-w-md text-lg leading-relaxed text-muted-foreground">
              Pimon reads your team’s calendars and inbox, finds a time that works, drafts the agenda and asks you before anything is
              sent.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to={me ? '/app' : '/sign-up'} className={cn(buttonVariants({ size: 'lg' }), 'h-11 px-5 text-[15px]')}>
                {me ? 'Open workspace' : 'Create your workspace'}
              </Link>
              {!me && (
                <Link to="/sign-in" className={cn(buttonVariants({ variant: 'outline', size: 'lg' }), 'h-11 px-5 text-[15px]')}>
                  Sign in
                </Link>
              )}
            </div>
          </div>

          <div className="relative mx-auto w-full max-w-[34rem]">
            <LazyOrb mood={mood} className="mx-auto aspect-square w-[78%] max-w-[26rem] sm:w-[70%]" />
            <div className="relative -mt-10 sm:-mt-14">
              <HeroDemo onMoodChange={setMood} />
            </div>
          </div>
        </section>

        <section className="border-t border-border/60">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 py-20 sm:px-6 lg:grid-cols-[1fr_1.4fr] lg:py-28">
            <div>
              <h2 className="text-3xl font-semibold tracking-[-0.02em] sm:text-4xl">Works where your team already works</h2>
              <p className="mt-4 max-w-sm text-muted-foreground">
                Connect Google or Microsoft once. Pimon uses the same access you have, nothing more.
              </p>
            </div>
            <ul className="divide-y divide-border/70 border-y border-border/70">
              {INTEGRATIONS.map((item) => (
                <li key={item.name} className="grid gap-1 py-5 sm:grid-cols-[11rem_1fr] sm:gap-6">
                  <span className="font-heading text-lg font-medium">{item.name}</span>
                  <span className="text-muted-foreground">{item.does}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="border-t border-border/60">
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-20 sm:px-6 lg:grid-cols-2 lg:py-28">
            <div className="max-w-md">
              <h2 className="text-3xl font-semibold tracking-[-0.02em] sm:text-4xl">Nothing goes out until you say so</h2>
              <p className="mt-4 text-muted-foreground">
                Pimon can look things up on its own. Sending an email, booking a meeting or inviting people waits for your OK, and it
                tells you exactly what will happen first.
              </p>
            </div>
            <ConfirmCard
              className="mx-auto w-full max-w-sm"
              title="Reply to Riya about the launch date"
              when="Sends from your Gmail as soon as you confirm"
              attendees="To Riya, cc the AI team"
              confirmLabel="Send reply"
              confirmedText="Reply sent from your Gmail."
              confirmed={replySent}
              onConfirm={() => setReplySent(true)}
            />
          </div>
        </section>

        <section className="border-t border-border/60">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 lg:py-28">
            <h2 className="max-w-2xl text-3xl font-semibold tracking-[-0.02em] sm:text-4xl">And soon, in the meeting itself</h2>
            <p className="mt-4 max-w-xl text-muted-foreground">
              Meetings inside Skedula with Pimon listening in. Ask it a question mid-call, and walk out with the decisions and action
              items already written up. This comes after calendar and mail.
            </p>
          </div>
        </section>

        <section className="border-t border-border/60">
          <div className="mx-auto flex max-w-6xl flex-col items-start gap-6 px-4 py-20 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
            <h2 className="max-w-xl text-3xl font-semibold tracking-[-0.02em] sm:text-4xl">Give Pimon your next meeting to set up.</h2>
            <Link to={me ? '/app' : '/sign-up'} className={cn(buttonVariants({ size: 'lg' }), 'h-11 px-5 text-[15px]')}>
              {me ? 'Open workspace' : 'Create your workspace'}
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-border/60">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-8 text-sm text-muted-foreground sm:px-6">
          <Wordmark small />
          <span>© {YEAR} Skedula</span>
        </div>
      </footer>
    </div>
  )
}
