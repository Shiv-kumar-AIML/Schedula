// What Pimon is doing, expressed as orb colour + motion (Glass palette, D30: indigo, violet, cyan). Shared by the landing demo, the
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
  // Resting: the design's glass sphere, slow breathing.
  idle: { core: '#3b3bc4', mid: '#6366f1', rim: '#a5b4fc', warm: 0.45, amp: 0.022, speed: 0.35, glow: 0.12 },
  // Taking a request: brighter, quicker ripples.
  listening: { core: '#4040cc', mid: '#7375ff', rim: '#c7d2fe', warm: 0.4, amp: 0.04, speed: 0.9, glow: 0.38 },
  // Reading calendars: the cyan of the aurora comes through.
  searching: { core: '#3443c0', mid: '#5b82f8', rim: '#67e8f9', warm: 0.3, amp: 0.034, speed: 1.2, glow: 0.48 },
  // Writing an agenda or a reply: the violet light comes up.
  drafting: { core: '#4a2bb8', mid: '#7c5cff', rim: '#e9a8ff', warm: 0.9, amp: 0.03, speed: 0.7, glow: 0.32 },
  // Needs your OK: calm and steady so the question is the focus.
  waiting: { core: '#3b3bc4', mid: '#6d6ff5', rim: '#f0abfc', warm: 0.6, amp: 0.018, speed: 0.3, glow: 0.26 },
  // Finished: settles with a green rim.
  done: { core: '#3340b0', mid: '#6366f1', rim: '#6ee7b7', warm: 0.35, amp: 0.02, speed: 0.4, glow: 0.2 },
}
