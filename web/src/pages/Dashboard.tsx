import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { CalendarDays, UserPlus, Users } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { usePimonStore } from '@/store/usePimonStore'
import { Button, buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import Composer from '@/components/pimon/Composer'
import LazyOrb from '@/components/pimon/orb/LazyOrb'
import { PIMON_SUGGESTIONS } from '@/lib/pimon'

const greeting = () => {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

export default function Dashboard() {
  const { me } = useAuth()
  const navigate = useNavigate()
  const { openConversation, send } = usePimonStore()
  const [draft, setDraft] = useState('')

  // Home is Pimon-first: asking here starts a fresh conversation on the Pimon page.
  const ask = async (text: string) => {
    const message = text.trim()
    if (!message) return
    await openConversation(null)
    navigate('/app/pimon')
    void send(message)
  }

  return (
    <div className="mx-auto max-w-5xl">
      <section className="grid items-center gap-6 md:grid-cols-[1fr_auto]">
        <div className="max-w-xl">
          <h1 className="text-3xl font-semibold tracking-[-0.025em] md:text-4xl">
            {greeting()}, {me?.user.firstName}.
          </h1>
          <p className="mt-2 text-muted-foreground">Tell Pimon what you need done.</p>
          <Composer value={draft} onChange={setDraft} onSubmit={() => ask(draft)} className="mt-6" placeholder="Set up a meeting, check who’s free, ask about your team…" />
          <div className="mt-3 flex flex-wrap gap-2">
            {PIMON_SUGGESTIONS.map((s) => (
              <Button key={s} variant="outline" size="sm" onClick={() => ask(s)}>
                {s}
              </Button>
            ))}
          </div>
        </div>
        <LazyOrb mood={draft ? 'listening' : 'idle'} className="mx-auto hidden aspect-square w-64 md:block" />
      </section>

      <section className="mt-12 grid gap-4 md:grid-cols-[1.4fr_1fr]">
        {/* No calendar data until an account is connected — say so rather than show a fake day. */}
        <div className="rounded-xl border bg-card/60 p-5">
          <div className="flex items-center gap-2">
            <CalendarDays className="size-4 text-cyan" />
            <h2 className="text-base font-semibold">Today</h2>
          </div>
          <p className="mt-6 max-w-sm text-sm text-muted-foreground">
            Connect Google or Microsoft and your meetings for the day show up here. Calendar connections are the next thing being built.
          </p>
        </div>
        <div className="space-y-4">
          <div className="rounded-xl border bg-card/60 p-5">
            <div className="flex items-center gap-2">
              <UserPlus className="size-4 text-cyan" />
              <h2 className="text-base font-semibold">Your people</h2>
            </div>
            <p className="mt-3 text-sm text-muted-foreground">Pimon can only schedule with people in this workspace. Invite your colleagues first.</p>
            <Link to="/app/people" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'mt-4')}>
              Open People
            </Link>
          </div>
          <div className="rounded-xl border bg-card/60 p-5">
            <div className="flex items-center gap-2">
              <Users className="size-4 text-cyan" />
              <h2 className="text-base font-semibold">Your teams</h2>
            </div>
            <p className="mt-3 text-sm text-muted-foreground">Pimon uses your teams to know who “my team” means.</p>
            <Link to="/app/teams" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'mt-4')}>
              Manage teams
            </Link>
          </div>
        </div>
      </section>
    </div>
  )
}
