import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Link2, ShieldCheck, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { apiErrorMessage } from '@/lib/utils'
import { useAuth } from '@/contexts/AuthContext'
import type { Employee } from '@/types/employee'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import PageHeader from '@/components/shared/PageHeader'
import EmployeeDirectory from '@/components/people/EmployeeDirectory'
import OrgChart from '@/components/people/OrgChart'
import AddEmployeeDialog from '@/components/people/AddEmployeeDialog'
import EditEmployeeDialog from '@/components/people/EditEmployeeDialog'
import JoinLinkDialog from '@/components/people/JoinLinkDialog'

type Tab = 'directory' | 'chart'
const TAB_KEY = 'skedula.peopleTab'

const savedTab = (): Tab => {
  try {
    const t = localStorage.getItem(TAB_KEY)
    return t === 'chart' ? t : 'directory'
  } catch {
    return 'directory'
  }
}

/** The company section: everyone and the org chart. Roles and access live in Settings. */
export default function People() {
  const { me } = useAuth()
  const [employees, setEmployees] = useState<Employee[] | null>(null)
  const [canManage, setCanManage] = useState(false)
  const [adding, setAdding] = useState(false)
  const [linking, setLinking] = useState(false)
  const [editing, setEditing] = useState<Employee | null>(null)
  const [tab, setTab] = useState<Tab>(savedTab)
  const isAdmin = me?.role === 'OWNER' || me?.role === 'ADMIN'

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<{
        employees: Employee[]
        canManage: boolean
      }>('/employees')
      setEmployees(data.employees)
      setCanManage(data.canManage)
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not load people.'))
      setEmployees([])
    }
  }, [])

  useEffect(() => {
    let live = true
    api
      .get<{ employees: Employee[]; canManage: boolean }>('/employees')
      .then(({ data }) => {
        if (!live) return
        setEmployees(data.employees)
        setCanManage(data.canManage)
      })
      .catch((err) => {
        if (!live) return
        toast.error(apiErrorMessage(err, 'Could not load people.'))
        setEmployees([])
      })
    return () => {
      live = false
    }
  }, [])

  const choose = (value: Tab) => {
    setTab(value)
    try {
      localStorage.setItem(TAB_KEY, value)
    } catch {
      /* remembering the tab is only a convenience */
    }
  }

  const active = employees?.filter((e) => e.status !== 'INVITED').length ?? 0
  const waiting = (employees?.length ?? 0) - active

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="People"
        subtitle={
          employees
            ? `${active} ${active === 1 ? 'person' : 'people'} at ${me?.organization?.name ?? 'your company'}${waiting ? ` · ${waiting} waiting to join` : ''}`
            : `Everyone at ${me?.organization?.name ?? 'your company'}.`
        }
        actions={
          canManage && (
            <div className="flex flex-wrap gap-2">
              <Button size="lg" variant="outline" onClick={() => setLinking(true)}>
                <Link2 /> Join link
              </Button>
              <Button size="lg" onClick={() => setAdding(true)}>
                <UserPlus /> Add employee
              </Button>
            </div>
          )
        }
      />
      <Tabs value={tab} onValueChange={(v) => choose(v as Tab)}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <TabsList>
            <TabsTrigger value="directory">Directory</TabsTrigger>
            <TabsTrigger value="chart">Org chart</TabsTrigger>
          </TabsList>
          {isAdmin && (
            <Link to="/app/settings/roles" className="inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-brand-text hover:underline">
              <ShieldCheck className="size-4" /> Roles & access
            </Link>
          )}
        </div>
        <TabsContent value="directory">
          <EmployeeDirectory employees={employees} canManage={canManage} onChanged={load} onEdit={setEditing} />
        </TabsContent>
        <TabsContent value="chart">
          <OrgChart employees={employees} meId={me?.user.id ?? null} />
        </TabsContent>
      </Tabs>
      {adding && <AddEmployeeDialog open onOpenChange={setAdding} onAdded={load} />}
      {linking && <JoinLinkDialog onOpenChange={setLinking} onChanged={load} />}
      {editing && <EditEmployeeDialog employee={editing} onOpenChange={(o) => !o && setEditing(null)} onSaved={load} />}
    </div>
  )
}
