import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Check, RotateCcw } from 'lucide-react'
import type { PimonMood } from '@/components/pimon/orb/moods'
import ConfirmCard from './ConfirmCard'

const REQUEST = 'Set up 45 minutes with the AI team tomorrow about AI Explorer. Check everyone’s calendar and draft an agenda.'

interface Step {
  mood: PimonMood
  text: string
  slots?: { time: string; best?: boolean }[]
  agenda?: string[]
}

// One illustrative run of a scheduling request, start to finish.
const STEPS: Step[] = [
  { mood: 'searching', text: 'Found the AI team: Aarav, Meera, Kabir, Riya and you.' },
  { mood: 'searching', text: 'Checked 5 calendars across Google and Outlook.' },
  {
    mood: 'searching',
    text: 'Three times work for everyone tomorrow. 2:30 pm has the fewest back-to-backs.',
    slots: [{ time: '11:00' }, { time: '2:30 pm', best: true }, { time: '4:00 pm' }],
  },
  { mood: 'drafting', text: 'Drafted the agenda.', agenda: ['Where AI Explorer stands', 'Options for memory management', 'Owners and next steps'] },
]

const TYPE_MS = 22
const STEP_MS = 1300

type Phase = 'typing' | 'working' | 'confirm' | 'sent'

export default function HeroDemo({ onMoodChange }: { onMoodChange: (mood: PimonMood) => void }) {
  const reduced = useReducedMotion()
  const [typed, setTyped] = useState(reduced ? REQUEST.length : 0)
  const [shown, setShown] = useState(reduced ? STEPS.length : 0)
  const [phase, setPhase] = useState<Phase>(reduced ? 'confirm' : 'typing')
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
    onMoodChange('listening')
    for (let i = 1; i <= REQUEST.length; i++) {
      timers.current.push(window.setTimeout(() => setTyped(i), i * TYPE_MS))
    }
    const afterTyping = REQUEST.length * TYPE_MS + 450
    STEPS.forEach((step, i) => {
      timers.current.push(
        window.setTimeout(() => {
          setPhase('working')
          setShown(i + 1)
          onMoodChange(step.mood)
        }, afterTyping + i * STEP_MS),
      )
    })
    timers.current.push(
      window.setTimeout(() => {
        setPhase('confirm')
        onMoodChange('waiting')
      }, afterTyping + STEPS.length * STEP_MS),
    )
  }, [onMoodChange])

  useEffect(() => {
    if (reduced) {
      onMoodChange('waiting')
      return
    }
    // Start once the page has painted, so the orb and the demo begin together.
    const start = window.setTimeout(play, 600)
    return () => {
      window.clearTimeout(start)
      clear()
    }
  }, [play, reduced, onMoodChange])

  const confirm = () => {
    setPhase('sent')
    onMoodChange('done')
  }

  return (
    <div className="bento bg-card p-4 sm:min-h-[35rem] sm:p-5" aria-label="Example: Pimon scheduling a meeting">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-bold tracking-wider text-muted-foreground uppercase">Example request</p>
        {(phase === 'confirm' || phase === 'sent') && !reduced && (
          <button onClick={play} className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-semibold text-muted-foreground hover:bg-muted hover:text-foreground">
            <RotateCcw className="size-3" /> Replay
          </button>
        )}
      </div>

      <p className="mt-2 min-h-[3lh] text-base leading-snug font-semibold sm:min-h-[2lh]">
        {REQUEST.slice(0, typed)}
        {phase === 'typing' && <span className="ml-0.5 inline-block h-4 w-[2px] translate-y-0.5 animate-pulse bg-brand" />}
      </p>

      <ol className="mt-4 space-y-3 border-l border-border pl-4">
        <AnimatePresence initial={false}>
          {STEPS.slice(0, shown).map((step) => (
            <motion.li
              key={step.text}
              initial={reduced ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
              className="relative text-sm text-muted-foreground"
            >
              <span className="absolute top-0.5 -left-[25px] flex size-3.5 items-center justify-center rounded-full bg-mint ring-2 ring-card">
                <Check className="size-2.5 text-primary-foreground" strokeWidth={4} />
              </span>
              {step.text}
              {step.slots && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {step.slots.map((slot) => (
                    <span
                      key={slot.time}
                      className={
                        slot.best
                          ? 'rounded-lg border-[1.5px] border-edge bg-brand px-2.5 py-1 text-xs font-bold text-primary-foreground shadow-[0_2px_0_var(--pop)]'
                          : 'rounded-lg border-2 border-border bg-card px-2.5 py-1 text-xs font-semibold'
                      }
                    >
                      {slot.time}
                    </span>
                  ))}
                </div>
              )}
              {step.agenda && (
                <ol className="mt-2 list-decimal space-y-0.5 pl-4 text-foreground/85 marker:font-bold marker:text-brand-text">
                  {step.agenda.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ol>
              )}
            </motion.li>
          ))}
        </AnimatePresence>
      </ol>

      <AnimatePresence>
        {(phase === 'confirm' || phase === 'sent') && (
          <motion.div
            initial={reduced ? false : { opacity: 0, y: 10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
            className="mt-4"
          >
            <ConfirmCard
              title="AI Explorer sync"
              when="Tomorrow, 2:30 – 3:15 pm"
              attendees="4 people, Google Meet link included"
              confirmed={phase === 'sent'}
              onConfirm={confirm}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
