import { lazy, Suspense } from 'react'
import { cn } from '@/lib/utils'
import type { PimonMood } from './moods'

const PimonOrb = lazy(() => import('./PimonOrb'))

// Shown while three.js loads and when WebGL is unavailable: a still, CSS-only orb in the
// same palette, so the layout never jumps.
function StillOrb({ ring }: { ring: boolean }) {
  return (
    <div className="relative flex size-full items-center justify-center">
      <div
        className={cn('aspect-square rounded-full', ring ? 'w-[40%]' : 'w-[58%]')}
        style={{
          // The design's sphere (D30): white highlight, indigo, violet and cyan light.
          background:
            'radial-gradient(circle at 32% 28%, rgba(255,255,255,.9) 0 6%, transparent 28%), radial-gradient(circle at 30% 40%, var(--brand) 0, transparent 62%), radial-gradient(circle at 72% 72%, var(--sky) 0, transparent 62%), radial-gradient(circle at 70% 25%, var(--cyan) 0, transparent 45%), var(--brand-soft)',
          boxShadow: '0 18px 40px -12px var(--glow), inset 0 -8px 24px rgba(0,0,0,.15)',
        }}
      />
      {ring && (
        <div
          className="absolute top-1/2 left-1/2 h-[24%] w-[84%] -translate-x-1/2 -translate-y-1/2 -rotate-[17deg] rounded-[50%] border-[3px]"
          style={{
            borderColor: 'color-mix(in oklch, var(--brand) 55%, transparent)',
            boxShadow: '0 0 24px color-mix(in oklch, var(--sky) 25%, transparent)',
          }}
        />
      )}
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
 * Pimon's orb, lazy-loaded. `ring` adds the orbit ring (Pimon page) — give that variant a
 * 4:3 box (`aspect-[4/3]`) so the ring's ends stay inside the frame.
 */
export default function LazyOrb({ mood = 'idle', ring = false, className }: { mood?: PimonMood; ring?: boolean; className?: string }) {
  return (
    <div className={cn('relative', className)}>
      {/* Soft halo behind the sphere — the "bloom" without a post-processing pass. */}
      <div
        className={cn('pointer-events-none absolute rounded-full opacity-70 blur-3xl', ring ? 'inset-x-[26%] inset-y-[14%]' : 'inset-[12%]')}
        style={{ background: 'radial-gradient(circle, color-mix(in oklch, var(--brand) 55%, transparent), transparent 70%)' }}
      />
      {supportsWebGL ? (
        <Suspense fallback={<StillOrb ring={ring} />}>
          <PimonOrb mood={mood} ring={ring} className="absolute inset-0" />
        </Suspense>
      ) : (
        <StillOrb ring={ring} />
      )}
    </div>
  )
}
