import { lazy, Suspense, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from '@/contexts/AuthContext'
import { NAV_ITEMS } from '@/lib/navigation'
import DashboardLayout from '@/layouts/DashboardLayout'

// Route-level code splitting: the landing page never downloads the app, and vice versa.
const Landing = lazy(() => import('@/pages/Landing'))
const SignIn = lazy(() => import('@/pages/SignIn'))
const SignUp = lazy(() => import('@/pages/SignUp'))
const Dashboard = lazy(() => import('@/pages/Dashboard'))
const Pimon = lazy(() => import('@/pages/Pimon'))
const Teams = lazy(() => import('@/pages/Teams'))
const ComingSoon = lazy(() => import('@/pages/ComingSoon'))

function FullPageLoader() {
  return <div className="flex min-h-dvh items-center justify-center text-sm text-muted-foreground">Loading…</div>
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth()
  if (loading) return <FullPageLoader />
  return me ? children : <Navigate to="/sign-in" replace />
}

function PublicOnly({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth()
  if (loading) return <FullPageLoader />
  return me ? <Navigate to="/app" replace /> : children
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Suspense fallback={<FullPageLoader />}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/sign-in" element={<PublicOnly><SignIn /></PublicOnly>} />
          <Route path="/sign-up" element={<PublicOnly><SignUp /></PublicOnly>} />
          <Route path="/app" element={<RequireAuth><DashboardLayout /></RequireAuth>}>
            <Route index element={<Dashboard />} />
            <Route path="pimon" element={<Pimon />} />
            <Route path="teams" element={<Teams />} />
            {NAV_ITEMS.filter((item) => item.comingSoon).map((item) => (
              <Route key={item.path} path={item.path.replace('/app/', '')} element={<ComingSoon title={item.label} />} />
            ))}
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </Suspense>
      </AuthProvider>
    </BrowserRouter>
  )
}
