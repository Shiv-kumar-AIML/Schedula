// What Pimon is doing, expressed as orb colour + motion (Desk palette, D26). Shared by the landing demo, the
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
  // Resting: deep teal, slow breathing.
  idle: { core: '#1b4f55', mid: '#2f7f86', rim: '#8fd6d9', warm: 0.3, amp: 0.045, speed: 0.35, glow: 0.1 },
  // Taking a request: brighter, quicker ripples.
  listening: { core: '#1f5a60', mid: '#3a959c', rim: '#b5e8ea', warm: 0.25, amp: 0.072, speed: 0.9, glow: 0.35 },
  // Reading calendars: a clearer, lighter teal.
  searching: { core: '#1d6067', mid: '#4fb3bb', rim: '#c4f0f2', warm: 0.15, amp: 0.059, speed: 1.2, glow: 0.45 },
  // Writing an agenda or a reply: the warm wood light comes up.
  drafting: { core: '#24484c', mid: '#3f8d93', rim: '#f1b88c', warm: 0.9, amp: 0.054, speed: 0.7, glow: 0.3 },
  // Needs your OK: calm and steady so the question is the focus.
  waiting: { core: '#1b4f55', mid: '#348a91', rim: '#e39a62', warm: 0.45, amp: 0.032, speed: 0.3, glow: 0.25 },
  // Finished: settles with a green rim.
  done: { core: '#1a4a4f', mid: '#2f7f86', rim: '#9fdc86', warm: 0.25, amp: 0.036, speed: 0.4, glow: 0.2 },
}
