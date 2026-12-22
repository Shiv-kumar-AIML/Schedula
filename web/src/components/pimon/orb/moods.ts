// What Pimon is doing, expressed as the character's colour and motion (D31). Shared by the
// landing demo, the Pimon page (thinking / running a tool / answering) and anywhere else
// Pimon appears.
export type PimonMood = 'idle' | 'listening' | 'searching' | 'drafting' | 'waiting' | 'done'

export interface MoodStyle {
  top: string // body colour at the upper left
  bottom: string // body colour at the lower right
  rim: string // edge light
  glow: number // 0..1 edge brightness
  speed: number // bobbing speed
  bob: number // bobbing height
  sway: number // side-to-side lean while busy
}

export const MOODS: Record<PimonMood, MoodStyle> = {
  // Resting: mint to lavender jelly-glass, slow breathing.
  idle: { top: '#8eeadf', bottom: '#c9a9f6', rim: '#f6efff', glow: 0.25, speed: 1.6, bob: 0.035, sway: 0 },
  // Taking a request: brighter, a little bouncier.
  listening: { top: '#9af0e6', bottom: '#cdb0fa', rim: '#ffffff', glow: 0.5, speed: 2.6, bob: 0.05, sway: 0 },
  // Reading calendars: cooler, rocks side to side like it's looking around.
  searching: { top: '#80e4f2', bottom: '#a9b8fb', rim: '#dcfbff', glow: 0.55, speed: 2.8, bob: 0.04, sway: 0.09 },
  // Writing an agenda or a reply: the violet comes up.
  drafting: { top: '#a3e4ee', bottom: '#d3a2f7', rim: '#fbe4ff', glow: 0.45, speed: 2.2, bob: 0.04, sway: 0.04 },
  // Needs your OK: calm and still so the question is the focus.
  waiting: { top: '#93e7df', bottom: '#d8b0f3', rim: '#ffe8f5', glow: 0.3, speed: 1.2, bob: 0.025, sway: 0 },
  // Finished: a mint glow (and a wave).
  done: { top: '#86efc8', bottom: '#bfaef7', rim: '#e9fff5', glow: 0.45, speed: 1.8, bob: 0.04, sway: 0 },
}

// The face and the shadow (fixed, not per mood).
export const FACE = { ink: '#262838', shine: '#ffffff', cheek: '#ff8fb8', blush: '#f5a8d8', shadow: '#9d86e8' }
