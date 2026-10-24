// What Pimon is doing, expressed as orb colour + motion. Shared by the landing demo, the
// chat (thinking / running a tool / answering) and anywhere else the orb appears.
export type PimonMood = 'idle' | 'listening' | 'searching' | 'drafting' | 'waiting' | 'done'

export interface MoodStyle {
  core: string
  mid: string
  rim: string
  warm: number // 0..1 ember rim light
  amp: number // surface displacement
  speed: number // noise time scale
  glow: number // extra rim brightness
}

export const MOODS: Record<PimonMood, MoodStyle> = {
  // Resting: deep violet, slow breathing.
  idle: { core: '#3b2a9e', mid: '#7a5cff', rim: '#9d7bff', warm: 0.35, amp: 0.045, speed: 0.35, glow: 0.1 },
  // Taking a request: brighter, quicker ripples.
  listening: { core: '#2b2392', mid: '#7c5cff', rim: '#b7a2ff', warm: 0.25, amp: 0.072, speed: 0.9, glow: 0.35 },
  // Reading calendars / mail: shifts toward electric blue and cyan.
  searching: { core: '#1a3fb8', mid: '#3d7bff', rim: '#36e2f0', warm: 0.1, amp: 0.059, speed: 1.2, glow: 0.45 },
  // Writing an agenda or a reply: the warm light comes up.
  drafting: { core: '#3a1f7a', mid: '#8a5cff', rim: '#ffb27a', warm: 0.9, amp: 0.054, speed: 0.7, glow: 0.3 },
  // Needs your OK: calm and steady so the question is the focus.
  waiting: { core: '#2a2a8a', mid: '#5f6bff', rim: '#36e2f0', warm: 0.4, amp: 0.032, speed: 0.3, glow: 0.25 },
  // Finished: settles to violet with a cyan rim.
  done: { core: '#24186a', mid: '#6d55ff', rim: '#36e2f0', warm: 0.3, amp: 0.036, speed: 0.4, glow: 0.2 },
}
