import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Check, RotateCcw } from 'lucide-react'
import LazyOrb from '@/components/pimon/orb/LazyOrb'
import type { PimonMood } from '@/components/pimon/orb/moods'
import ConfirmCard from './ConfirmCard'

const REQUEST = 'Set up a design review with the Dev team tomorrow at 3, 45 minutes.'

interface Step {
  mood: PimonMood
  text: string
}

// One illustrative run of a scheduling request, start to finish (design screen 01).
const STEPS: Step[] = [
  { mood: 'searching', text: 'Found the Dev team · 5 people' },
  { mood: 'searching', text: 'Checked 5 calendars for tomorrow · all free at 3' },
  { mood: 'drafting', text: 'Drafted the invite and a short agenda' },
]

const TYPE_MS = 26
const STEP_MS = 1100

type Phase = 'typing' | 'working' | 'confirm' | 'sent'

const STATUS: Record<Phase, string> = {
  typing: 'Listening…',
  working: 'Checking calendars…',
  confirm: 'Checked 5 calendars · 2 seconds',
  sent: 'Booked · invites sent',
}

// The landing page's one orchestrated moment: Pimon takes a request, works, and stops to ask.
export default function HeroDemo() {
  const reduced = useReducedMotion()
  const [typed, setTyped] = useState(reduced ? REQUEST.length : 0)
  const [shown, setShown] = useState(reduced ? STEPS.length : 0)
  const [phase, setPhase] = useState<Phase>(reduced ? 'confirm' : 'typing')
  const [mood, setMood] = useState<PimonMood>(reduced ? 'waiting' : 'idle')
  const timers = useRef<number[]>([])

  const clear = () => {
    timers.current.forEach(window.clearTimeout)
    timers.current = []
  }

  const play = useCallback(() => {
    clear()
    setTyped(0)
    setShown(0)
    setPhase('typing')
    setMood('listening')
    for (let i = 1; i <= REQUEST.length; i++) {
      timers.current.push(window.setTimeout(() => setTyped(i), i * TYPE_MS))
    }
    const afterTyping = REQUEST.length * TYPE_MS + 400
    STEPS.forEach((step, i) => {
      timers.current.push(
        window.setTimeout(() => {
          setPhase('working')
          setShown(i + 1)
          setMood(step.mood)
        }, afterTyping + i * STEP_MS),
      )
    })
    timers.current.push(
      window.setTimeout(() => {
        setPhase('confirm')
        setMood('waiting')
      }, afterTyping + STEPS.length * STEP_MS),
    )
  }, [])

  useEffect(() => {
    if (reduced) return
    // Start once the page has painted.
    const start = window.setTimeout(play, 600)
    return () => {
      window.clearTimeout(start)
      clear()
    }
  }, [play, reduced])

  const confirm = () => {
    setPhase('sent')
    setMood('done')
  }

  return (
    <div className="tile-4 bento p-5 sm:min-h-[27rem] sm:p-6" aria-label="Example: Pimon scheduling a meeting">
      <div className="flex items-center gap-3">
        <LazyOrb mood={mood} className="size-11 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Pimon</p>
          <p className="text-[13px] text-muted-foreground" aria-live="polite">
            {STATUS[phase]}
          </p>
        </div>
        {(phase === 'confirm' || phase === 'sent') && !reduced && (
          <button onClick={play} className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-semibold text-muted-foreground hover:bg-muted hover:text-foreground">
            <RotateCcw className="size-3" /> Replay
          </button>
        )}
      </div>

      <div className="panel mt-4 min-h-[3.25rem] px-4 py-3 text-sm">
        “{REQUEST.slice(0, typed)}
        {phase === 'typing' ? <span className="ml-0.5 inline-block h-4 w-[2px] translate-y-0.5 animate-pulse bg-brand" /> : '”'}
      </div>

      <ol className="mt-3 space-y-1.5 px-1">
        <AnimatePresence initial={false}>
          {STEPS.slice(0, shown).map((step) => (
            <motion.li
              key={step.text}
              initial={reduced ? false : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
              className="flex items-center gap-2 text-[13px] text-muted-foreground"
            >
              <Check className="size-3.5 shrink-0 text-mint" strokeWidth={3} />
              {step.text}
            </motion.li>
          ))}
        </AnimatePresence>
      </ol>

      <AnimatePresence>
        {(phase === 'confirm' || phase === 'sent') && (
          <motion.div
            initial={reduced ? false : { opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
            className="mt-4"
          >
            <ConfirmCard
              title="Design review with the Dev team"
              when="Tomorrow · 3:00 to 3:45 PM"
              people={['AM', 'PS', 'RV', 'NG']}
              attendees="5 people · all free"
              confirmLabel="Book it"
              confirmedText="Booked. Everyone has the invite."
              confirmed={phase === 'sent'}
              onConfirm={confirm}
              onChange={play}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
