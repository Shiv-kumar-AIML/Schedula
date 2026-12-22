import axios, { type AxiosError, type InternalAxiosRequestConfig } from 'axios'

// The web app only ever talks to the Skedula API gateway — never to ai-service.
export const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4050/api'

const api = axios.create({
  baseURL: `${API_URL}/app`,
  withCredentials: true, // httpOnly access/refresh cookies
  // The API sets a readable XSRF-TOKEN cookie; axios mirrors it into X-XSRF-TOKEN even
  // though the API is on another origin/port (double-submit CSRF).
  withXSRFToken: true,
})

export const readCsrfToken = (): string | null => {
  const match = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/)
  return match ? decodeURIComponent(match[1]!) : null
}

// Single-flight: /auth/refresh rotates the refresh token, so two concurrent refreshes would
// present an already-rotated token and log the user out. Every caller (this interceptor and
// the fetch()-based Pimon stream) shares the one in-flight attempt.
let refreshInFlight: Promise<boolean> | null = null
export const refreshSession = (): Promise<boolean> => {
  refreshInFlight ??= axios
    .post(`${API_URL}/app/auth/refresh`, {}, { withCredentials: true, withXSRFToken: true })
    .then(
      () => true,
      () => false,
    )
    .finally(() => {
      refreshInFlight = null
    })
  return refreshInFlight
}

const PUBLIC_ROUTES = ['/', '/sign-in', '/sign-up', '/onboarding']
const isPublicPath = (path: string) => PUBLIC_ROUTES.includes(path) || path.startsWith('/invite/')

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const original = error.config as (InternalAxiosRequestConfig & { _retry?: boolean }) | undefined
    const url = original?.url ?? ''
    const isAuthCall = /\/auth\/(login|register|refresh)$/.test(url)

    if (error.response?.status === 401 && original && !original._retry && !isAuthCall) {
      original._retry = true
      const refreshed = await refreshSession()
      // Even when our refresh lost, another tab may have just rotated the session: the cookies are
      // shared, so the request is tried once more before signing out.
      try {
        return await api(original)
      } catch (retryError) {
        const signedOut = !refreshed && (retryError as AxiosError).response?.status === 401
        // A /me probe on app start just means "not signed in" — no redirect.
        if (signedOut && !url.endsWith('/auth/me') && !isPublicPath(window.location.pathname)) {
          window.location.assign('/sign-in')
        }
        return Promise.reject(retryError)
      }
    }
    // Signed in but not in a workspace (or just removed from it): finish onboarding first.
    const code = (error.response?.data as { code?: string } | undefined)?.code
    if (error.response?.status === 403 && code === 'NO_WORKSPACE' && window.location.pathname !== '/onboarding') {
      window.location.assign('/onboarding')
    }
    return Promise.reject(error)
  },
)

export default api
