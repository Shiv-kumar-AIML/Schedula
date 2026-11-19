// What Pimon is doing, expressed as orb colour + motion (Bento Blue palette, D25). Shared by the landing demo, the
// chat (thinking / running a tool / answering) and anywhere else the orb appears.
export type PimonMood = 'idle' | 'listening' | 'searching' | 'drafting' | 'waiting' | 'done'

export interface MoodStyle {
  core: string
  mid: string
  rim: string
  warm: number // 0..1 rose rim light
  amp: number // surface displacement
  speed: number // noise time scale
  glow: number // extra rim brightness
}

export const MOODS: Record<PimonMood, MoodStyle> = {
  // Resting: deep cobalt, slow breathing.
  idle: { core: '#1636b8', mid: '#2b59ff', rim: '#7ea2ff', warm: 0.25, amp: 0.045, speed: 0.35, glow: 0.1 },
  // Taking a request: brighter, quicker ripples.
  listening: { core: '#1840d0', mid: '#3a6bff', rim: '#a9c1ff', warm: 0.2, amp: 0.072, speed: 0.9, glow: 0.35 },
  // Reading calendars: shifts toward sky blue.
  searching: { core: '#0f4fc4', mid: '#2f8cff', rim: '#4cc9ff', warm: 0.1, amp: 0.059, speed: 1.2, glow: 0.45 },
  // Writing an agenda or a reply: a warm rose rim comes up.
  drafting: { core: '#1a2f9e', mid: '#4a63ff', rim: '#ff8fa3', warm: 0.85, amp: 0.054, speed: 0.7, glow: 0.3 },
  // Needs your OK: calm and steady so the question is the focus.
  waiting: { core: '#1638a8', mid: '#3d66ff', rim: '#4cc9ff', warm: 0.35, amp: 0.032, speed: 0.3, glow: 0.25 },
  // Finished: settles with a mint rim.
  done: { core: '#13319a', mid: '#2b59ff', rim: '#3fd1a8', warm: 0.25, amp: 0.036, speed: 0.4, glow: 0.2 },
}
