import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { useAuth } from '@/contexts/AuthContext'
import type { MyEmployee } from '@/types/employee'
import JoiningDateCard from '@/components/people/JoiningDateCard'

/** Home: asks once for the real first day when the record only has the day they arrived in Skedula. */
export default function JoiningDatePrompt() {
  const { me, refreshMe } = useAuth()
  const [ask, setAsk] = useState(false)
  useEffect(() => {
    let live = true
    api.get<MyEmployee>('/employees/me').then(
      (r) => live && setAsk(!r.data.employee.joiningDateConfirmed),
      () => {},
    )
    return () => {
      live = false
    }
  }, [])
  if (!ask || !me?.organization) return null
  return (
    <JoiningDateCard
      company={me.organization.name}
      onSaved={() => {
        setAsk(false)
        toast.success('Saved. Your leave and anniversaries use it now.')
        void refreshMe()
      }}
    />
  )
}
