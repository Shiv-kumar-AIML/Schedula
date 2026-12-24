import { lazy, Suspense, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useSearchParams } from 'react-router-dom'
import { safeNext } from '@/lib/utils'
import { AuthProvider, useAuth } from '@/contexts/AuthContext'
import { NAV_ITEMS } from '@/lib/navigation'
import DashboardLayout from '@/layouts/DashboardLayout'

// Route-level code splitting: the landing page never downloads the app, and vice versa.
const Landing = lazy(() => import('@/pages/Landing'))
const SignIn = lazy(() => import('@/pages/SignIn'))
const SignUp = lazy(() => import('@/pages/SignUp'))
const Onboarding = lazy(() => import('@/pages/Onboarding'))
const InviteAccept = lazy(() => import('@/pages/InviteAccept'))
const Dashboard = lazy(() => import('@/pages/Dashboard'))
const Pimon = lazy(() => import('@/pages/Pimon'))
const Teams = lazy(() => import('@/pages/Teams'))
const TeamDetail = lazy(() => import('@/pages/TeamDetail'))
const People = lazy(() => import('@/pages/People'))
const Welcome = lazy(() => import('@/pages/Welcome'))
const CompanySetup = lazy(() => import('@/pages/CompanySetup'))
const Tasks = lazy(() => import('@/pages/Tasks'))
const Leave = lazy(() => import('@/pages/Leave'))
const Chat = lazy(() => import('@/pages/Chat'))
const Calendar = lazy(() => import('@/pages/Calendar'))
const Meetings = lazy(() => import('@/pages/Meetings'))
const MeetingDetail = lazy(() => import('@/pages/MeetingDetail'))
const MeetingRoom = lazy(() => import('@/pages/MeetingRoom'))
const GuestJoin = lazy(() => import('@/pages/GuestJoin'))
const ComingSoon = lazy(() => import('@/pages/ComingSoon'))
const Settings = lazy(() => import('@/pages/Settings'))

function FullPageLoader() {
  return <div className="flex min-h-dvh items-center justify-center text-sm text-muted-foreground">Loading…</div>
}

/** Signed in AND inside a workspace. No workspace yet → onboarding. */
function RequireWorkspace({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth()
  if (loading) return <FullPageLoader />
  if (!me) return <Navigate to="/sign-in" replace />
  if (!me.organization) return <Navigate to="/onboarding" replace />
  return children
}

/** Signed in but without a workspace — the onboarding screen. */
function RequireOnboarding({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth()
  if (loading) return <FullPageLoader />
  if (!me) return <Navigate to="/sign-in" replace />
  if (me.organization) return <Navigate to="/app" replace />
  return children
}

function PublicOnly({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth()
  const [params] = useSearchParams()
  if (loading) return <FullPageLoader />
  // Signed in from an invite's "developer sign-in": go back to the invite, not the app.
  if (me) return <Navigate to={safeNext(params, me.organization ? '/app' : '/onboarding')} replace />
  return children
}

/** The password sign-up only exists while the API allows it (development). */
function DevSignUp() {
  const { config, loading } = useAuth()
  if (loading) return <FullPageLoader />
  return config?.passwordLogin ? <SignUp /> : <Navigate to="/sign-in" replace />
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Suspense fallback={<FullPageLoader />}>
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/sign-in" element={<PublicOnly><SignIn /></PublicOnly>} />
            <Route path="/sign-up" element={<PublicOnly><DevSignUp /></PublicOnly>} />
            <Route path="/onboarding" element={<RequireOnboarding><Onboarding /></RequireOnboarding>} />
            <Route path="/invite/:token" element={<InviteAccept />} />
            <Route path="/join/:token" element={<GuestJoin />} />
            <Route path="/app/welcome" element={<RequireWorkspace><Welcome /></RequireWorkspace>} />
            <Route path="/app" element={<RequireWorkspace><DashboardLayout /></RequireWorkspace>}>
              <Route index element={<Dashboard />} />
              <Route path="pimon" element={<Pimon />} />
              <Route path="teams" element={<Teams />} />
              <Route path="teams/:id" element={<TeamDetail />} />
              <Route path="people" element={<People />} />
              <Route path="company/setup" element={<CompanySetup />} />
              <Route path="tasks" element={<Tasks />} />
              <Route path="leave" element={<Leave />} />
              <Route path="calendar" element={<Calendar />} />
              <Route path="meetings" element={<Meetings />} />
              <Route path="meetings/:id" element={<MeetingDetail />} />
              <Route path="meetings/:id/room" element={<MeetingRoom />} />
              <Route path="settings" element={<Settings />} />
              <Route path="settings/:section" element={<Settings />} />
              <Route path="chat" element={<Chat />} />
              <Route path="chat/:conversationId" element={<Chat />} />
              {NAV_ITEMS.filter((item) => item.comingSoon).map((item) => (
                <Route key={item.path} path={item.path.replace('/app/', '')} element={<ComingSoon title={item.label} promise={item.promise} />} />
              ))}
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </AuthProvider>
    </BrowserRouter>
  )
}
