// The sound of an incoming call: two soft notes every three seconds, made in the browser (no audio
// file). With several tabs open only one of them rings (Web Locks). A browser that blocks sound
// before the first click just stays quiet; the call card is on screen either way.

const EVERY_MS = 3000

const chime = (context: AudioContext) => {
  for (const [frequency, at] of [
    [659, 0],
    [784, 0.22],
  ] as const) {
    const tone = context.createOscillator()
    const volume = context.createGain()
    const start = context.currentTime + at
    tone.type = 'sine'
    tone.frequency.value = frequency
    volume.gain.setValueAtTime(0, start)
    volume.gain.linearRampToValueAtTime(0.12, start + 0.03)
    volume.gain.exponentialRampToValueAtTime(0.001, start + 0.5)
    tone.connect(volume).connect(context.destination)
    tone.start(start)
    tone.stop(start + 0.55)
  }
}

/** Rings until the returned function is called. */
export function playRing(): () => void {
  let release = () => {}
  let stopped = false
  const ring = async () => {
    if (stopped || typeof AudioContext === 'undefined') return
    const context = new AudioContext()
    chime(context)
    const timer = window.setInterval(() => chime(context), EVERY_MS)
    await new Promise<void>((resolve) => (release = resolve))
    window.clearInterval(timer)
    await context.close().catch(() => {})
  }
  if (navigator.locks) void navigator.locks.request('skedula-ring', { ifAvailable: true }, (lock) => (lock ? ring() : undefined)).catch(() => {})
  else void ring()
  return () => {
    stopped = true
    release()
  }
}
