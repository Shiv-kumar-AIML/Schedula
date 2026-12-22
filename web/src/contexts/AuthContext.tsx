import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import api, { API_URL } from '@/lib/api'
import type { AuthConfig, Me } from '@/types/auth'

interface RegisterInput {
  firstName: string
  lastName?: string
  email: string
  password: string
  // Omit when signing up from a joining link: just the account, no workspace of their own.
  organizationName?: string
  timezone: string
}

interface AuthContextValue {
  me: Me | null
  config: AuthConfig | null
  loading: boolean
  /** Full-page redirect to Google/Microsoft; an invite token is accepted after sign-in. */
  continueWith: (provider: 'google' | 'microsoft', inviteToken?: string) => void
  /** Development-only password sign-in (config.passwordLogin). */
  login: (email: string, password: string) => Promise<void>
  register: (input: RegisterInput) => Promise<void>
  createWorkspace: (name: string, timezone: string) => Promise<void>
  acceptInvitation: (by: { token: string } | { invitationId: string }) => Promise<void>
  switchWorkspace: (organizationId: string) => Promise<void>
  logout: () => Promise<void>
  refreshMe: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

/**
 * Who a tab is showing: the person and the workspace. A browser holds ONE sign-in (the cookie),
 * shared by every tab — so when it changes in one tab, the others must not keep showing (and
 * acting as) someone else.
 */
const identityOf = (me: Me | null) => (me ? `${me.user.id}:${me.organization?.id ?? ''}` : 'signed-out')
const AUTH_CHANNEL = 'skedula-auth'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null)
  const [config, setConfig] = useState<AuthConfig | null>(null)
  const [loading, setLoading] = useState(true)
  const shown = useRef<string | null>(null)
  const channel = useRef<BroadcastChannel | null>(null)

  /** This tab now shows `me`; tell the other tabs, so any showing someone else reloads. */
  const show = useCallback((next: Me | null) => {
    setMe(next)
    const id = identityOf(next)
    if (shown.current !== id) {
      shown.current = id
      channel.current?.postMessage(id)
    }
  }, [])

  const refreshMe = useCallback(async () => {
    try {
      const { data } = await api.get<Me>('/auth/me')
      show(data)
    } catch {
      show(null)
    }
  }, [show])

  useEffect(() => {
    // Another tab changed who's signed in (or the workspace): reload as that person, so this tab
    // never shows one account while the browser acts as another.
    const reloadIfChanged = (id: string) => {
      if (shown.current !== null && id !== shown.current) window.location.reload()
    }
    if (typeof BroadcastChannel !== 'undefined') {
      channel.current = new BroadcastChannel(AUTH_CHANNEL)
      channel.current.onmessage = (e: MessageEvent<string>) => reloadIfChanged(e.data)
    }
    // Coming back to the tab (also covers a Google/Microsoft sign-in, which reloads its own tab).
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || shown.current === null) return
      api.get<Me>('/auth/me').then(
        ({ data }) => reloadIfChanged(identityOf(data)),
        () => reloadIfChanged('signed-out'),
      )
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      channel.current?.close()
      channel.current = null
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  useEffect(() => {
    Promise.all([
      refreshMe(),
      api.get<AuthConfig>('/auth/config').then(
        ({ data }) => setConfig(data),
        () => setConfig({ providers: { google: false, microsoft: false }, passwordLogin: false }),
      ),
    ]).finally(() => setLoading(false))
  }, [refreshMe])

  const continueWith = useCallback((provider: 'google' | 'microsoft', inviteToken?: string) => {
    const query = inviteToken ? `?invite=${encodeURIComponent(inviteToken)}` : ''
    window.location.assign(`${API_URL}/app/auth/${provider}${query}`)
  }, [])

  const login = useCallback(
    async (email: string, password: string) => {
      await api.post('/auth/login', { email, password })
      await refreshMe()
    },
    [refreshMe],
  )

  const register = useCallback(
    async (input: RegisterInput) => {
      await api.post('/auth/register', input)
      await refreshMe()
    },
    [refreshMe],
  )

  const createWorkspace = useCallback(
    async (name: string, timezone: string) => {
      await api.post('/organizations', { name, timezone })
      await refreshMe()
    },
    [refreshMe],
  )

  const acceptInvitation = useCallback(
    async (by: { token: string } | { invitationId: string }) => {
      await api.post('/invitations/accept', by)
      await refreshMe()
    },
    [refreshMe],
  )

  const switchWorkspace = useCallback(
    async (organizationId: string) => {
      await api.post('/auth/switch-organization', { organizationId })
      await refreshMe()
    },
    [refreshMe],
  )

  const logout = useCallback(async () => {
    await api.post('/auth/logout').catch(() => {})
    show(null)
  }, [show])

  return (
    <AuthContext.Provider
      value={{ me, config, loading, continueWith, login, register, createWorkspace, acceptInvitation, switchWorkspace, logout, refreshMe }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}
