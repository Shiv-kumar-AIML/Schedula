import { useSyncExternalStore } from 'react'

// Light / dark / follow the system. The choice lives in localStorage (a per-browser
// convenience); index.html applies it before the first paint so there's no flash.
export type ThemeChoice = 'light' | 'dark' | 'system'

const KEY = 'skedula.theme'
const media = () => window.matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<() => void>()

export const readChoice = (): ThemeChoice => {
  try {
    const value = window.localStorage.getItem(KEY)
    return value === 'light' || value === 'dark' ? value : 'system'
  } catch {
    return 'system'
  }
}

const resolve = (choice: ThemeChoice): 'light' | 'dark' => (choice === 'system' ? (media().matches ? 'dark' : 'light') : choice)

const apply = () => {
  const mode = resolve(readChoice())
  const root = document.documentElement
  root.classList.toggle('dark', mode === 'dark')
  root.style.colorScheme = mode
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', mode === 'dark' ? '#0b0e14' : '#f3f5f9')
  listeners.forEach((fn) => fn())
}

export const setThemeChoice = (choice: ThemeChoice) => {
  try {
    if (choice === 'system') window.localStorage.removeItem(KEY)
    else window.localStorage.setItem(KEY, choice)
  } catch {
    // Not remembered — the theme still changes for this visit.
  }
  apply()
}

/** Re-apply when the OS switches between light and dark (only matters for "system"). */
export const watchSystemTheme = () => {
  const onChange = () => readChoice() === 'system' && apply()
  media().addEventListener('change', onChange)
  return () => media().removeEventListener('change', onChange)
}

const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** The mode actually showing right now. */
export const useResolvedTheme = () =>
  useSyncExternalStore(subscribe, () => (document.documentElement.classList.contains('dark') ? 'dark' : 'light'))

export const useThemeChoice = () => useSyncExternalStore(subscribe, readChoice)
