import { lazy, Suspense, useState } from 'react'
import { cn } from '@/lib/utils'
import type { PimonMood } from './moods'

const PimonOrb = lazy(() => import('./PimonOrb'))

// Shown while three.js loads and when WebGL is unavailable: a still, CSS-only Pimon in the same
// spot and colours as the 3D one (body ~65% of the box), so the layout never jumps.
function StillOrb() {
  return (
    <div className="absolute inset-0">
      {/* feet */}
      <span className="absolute top-[72%] left-[32.7%] h-[15.5%] w-[11.8%] rounded-full bg-(--pimon-bottom) opacity-80" />
      <span className="absolute top-[72%] left-[52.3%] h-[15.5%] w-[11.8%] rounded-full bg-(--pimon-bottom) opacity-80" />
      {/* hands */}
      <span className="absolute top-[47.6%] left-[7.9%] size-[13%] rounded-full bg-(--pimon-bottom) opacity-80" />
      <span className="absolute top-[47.6%] left-[75.9%] size-[13%] rounded-full bg-(--pimon-bottom) opacity-80" />
      {/* body */}
      <span
        className="absolute top-[14%] left-[14.4%] h-[65.4%] w-[68%] rounded-full"
        style={{
          background:
            'radial-gradient(circle at 30% 22%, rgba(255,255,255,.85) 0 5%, transparent 20%), linear-gradient(140deg, var(--pimon-top) 15%, var(--pimon-bottom) 85%)',
          boxShadow: 'inset 0 0 0 2px rgba(255,255,255,.55), inset -10px -14px 30px rgba(120,90,200,.18)',
        }}
      >
        <span className="absolute top-[38%] left-[28%] h-[13%] w-[9%] rounded-full bg-(--pimon-ink)" />
        <span className="absolute top-[38%] right-[28%] h-[13%] w-[9%] rounded-full bg-(--pimon-ink)" />
        <span className="absolute top-[49%] left-[42%] h-[8%] w-[16%] rounded-b-full border-[2px] border-t-0 border-(--pimon-ink)" />
        <span className="absolute top-[50%] left-[17%] h-[9%] w-[15%] rounded-full bg-(--pimon-cheek) opacity-80" />
        <span className="absolute top-[50%] right-[17%] h-[9%] w-[15%] rounded-full bg-(--pimon-cheek) opacity-80" />
      </span>
    </div>
  )
}

const supportsWebGL = (() => {
  try {
    const canvas = document.createElement('canvas')
    return !!(canvas.getContext('webgl2') || canvas.getContext('webgl'))
  } catch {
    return false
  }
})()

/**
 * Pimon, lazy-loaded (three.js stays out of the main bundle). Give it a square box. `still`: the
 * CSS-only Pimon, for small repeated avatars (one WebGL canvas per chat message would be too many).
 */
export default function LazyOrb({ mood = 'idle', className, still }: { mood?: PimonMood; className?: string; still?: boolean }) {
  // The GPU can drop the WebGL context (driver reset, too many canvases): show the still Pimon then.
  const [lost, setLost] = useState(false)
  if (still)
    return (
      <div className={cn('relative', className)} aria-hidden>
        <StillOrb />
      </div>
    )
  return (
    <div className={cn('relative', className)}>
      {/* Soft lavender halo behind Pimon — the "bloom" without a post-processing pass. */}
      <div
        className="pointer-events-none absolute inset-[14%] rounded-full opacity-60 blur-3xl"
        style={{ background: 'radial-gradient(circle, color-mix(in oklch, var(--pimon-bottom) 70%, transparent), transparent 70%)' }}
      />
      {supportsWebGL && !lost ? (
        <Suspense fallback={<StillOrb />}>
          <PimonOrb mood={mood} className="absolute inset-0" onContextLost={() => setLost(true)} />
        </Suspense>
      ) : (
        <StillOrb />
      )}
    </div>
  )
}
