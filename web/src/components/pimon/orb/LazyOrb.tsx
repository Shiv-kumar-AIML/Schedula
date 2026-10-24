import { lazy, Suspense } from 'react'
import { cn } from '@/lib/utils'
import type { PimonMood } from './moods'

const PimonOrb = lazy(() => import('./PimonOrb'))

// Shown while three.js loads and when WebGL is unavailable: a still, CSS-only orb in the
// same palette, so the layout never jumps.
function StillOrb() {
  return (
    <div className="flex size-full items-center justify-center">
      <div
        className="aspect-square w-[58%] rounded-full"
        style={{
          background:
            'radial-gradient(circle at 38% 32%, color-mix(in oklch, var(--cyan) 70%, white) 0%, var(--electric) 32%, var(--violet) 62%, #2a1c7a 100%)',
          boxShadow: '0 0 80px 10px color-mix(in oklch, var(--violet) 35%, transparent)',
        }}
      />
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

export default function LazyOrb({ mood = 'idle', className }: { mood?: PimonMood; className?: string }) {
  return (
    <div className={cn('relative', className)}>
      {/* Soft halo behind the sphere — the "bloom" without a post-processing pass. */}
      <div
        className="pointer-events-none absolute inset-[12%] rounded-full opacity-70 blur-3xl"
        style={{ background: 'radial-gradient(circle, color-mix(in oklch, var(--violet) 55%, transparent), transparent 70%)' }}
      />
      {supportsWebGL ? (
        <Suspense fallback={<StillOrb />}>
          <PimonOrb mood={mood} className="absolute inset-0" />
        </Suspense>
      ) : (
        <StillOrb />
      )}
    </div>
  )
}
