import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import api from '@/lib/api'
import type { Me } from '@/types/auth'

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
  loading: boolean
  login: (email: string, password: string) => Promise<void>
  register: (input: RegisterInput) => Promise<void>
  logout: () => Promise<void>
  refreshMe: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null)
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
    refreshMe().finally(() => setLoading(false))
  }, [refreshMe])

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

  const logout = useCallback(async () => {
    await api.post('/auth/logout').catch(() => {})
    setMe(null)
  }, [])

  return <AuthContext.Provider value={{ me, loading, login, register, logout, refreshMe }}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}
