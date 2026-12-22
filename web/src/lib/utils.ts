import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export const fullName = (first?: string | null, last?: string | null) => [first, last].filter(Boolean).join(' ')

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('') || '?'

// The API's error body is `{ message, errors? }` — show its own message when there is one.
export const apiErrorMessage = (error: unknown, fallback: string): string => {
  const data = (error as { response?: { data?: { message?: unknown } } })?.response?.data
  return typeof data?.message === 'string' && data.message ? data.message : fallback
}

// A person without a photo gets a steady colour from the brand palette (same name → same colour).
const AVATAR_COLORS = ['var(--avatar-1)', 'var(--avatar-2)', 'var(--avatar-3)', 'var(--avatar-4)'] as const
export const avatarColor = (seed: string) => AVATAR_COLORS[[...seed].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 11) % AVATAR_COLORS.length]!

/**
 * Where to go after signing in: the `next` query value, but only an in-app path we trust
 * (an invite or the app). Anything else — another site, a protocol-relative URL — is ignored.
 */
export const safeNext = (params: URLSearchParams, fallback: string) => {
  const next = params.get('next') ?? ''
  return /^\/(invite\/[A-Za-z0-9_-]{20,128}|app(\/[A-Za-z0-9/_?=&-]*)?)$/.test(next) ? next : fallback
}
