import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import api, { API_URL } from '@/lib/api'
import type { AuthConfig, Me } from '@/types/auth'

interface RegisterInput {
  firstName: string
  lastName?: string
  email: string
  password: string
  organizationName: string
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

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null)
  const [config, setConfig] = useState<AuthConfig | null>(null)
  const [loading, setLoading] = useState(true)

  const refreshMe = useCallback(async () => {
    try {
      const { data } = await api.get<Me>('/auth/me')
      setMe(data)
    } catch {
      setMe(null)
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
    setMe(null)
  }, [])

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
