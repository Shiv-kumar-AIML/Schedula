import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { apiErrorMessage } from '@/lib/utils'
import { useNotificationStore } from '@/store/useNotificationStore'
import type { NotificationPreference } from '@/types/employee'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import SectionTitle from './SectionTitle'

/** Per kind of notification: does it land in the bell, and does it pop up. Saves on each toggle. */
export default function NotificationsSection() {
  const [prefs, setPrefs] = useState<NotificationPreference[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    api.get<{ preferences: NotificationPreference[] }>('/notifications/preferences').then(
      (r) => live && setPrefs(r.data.preferences),
      (err) => live && toast.error(apiErrorMessage(err, 'Could not load your notification settings.')),
    )
    return () => {
      live = false
    }
  }, [])

  const change = async (kind: string, patch: { bell?: boolean; popup?: boolean }) => {
    const before = prefs
    setBusy(kind)
    setPrefs((p) => p?.map((x) => (x.kind === kind ? { ...x, ...patch } : x)) ?? p)
    try {
      const { data } = await api.put<{ preferences: NotificationPreference[] }>('/notifications/preferences', { kind, ...patch })
      setPrefs(data.preferences)
      useNotificationStore.getState().setPreferences(data.preferences)
    } catch (err) {
      setPrefs(before)
      toast.error(apiErrorMessage(err, 'Could not save that.'))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div>
      <SectionTitle title="Notifications">Everything that needs you lands in your bell. Choose what also pops up while you work.</SectionTitle>
      {!prefs ? (
        <Skeleton className="h-72" />
      ) : (
        <div className="bento overflow-x-auto p-2 sm:p-4">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] font-bold tracking-wide text-muted-foreground uppercase">
                <th className="px-2 py-2 font-bold">What</th>
                <th className="w-16 px-2 py-2 text-center font-bold">Bell</th>
                <th className="w-16 px-2 py-2 text-center font-bold">Pop-up</th>
              </tr>
            </thead>
            <tbody>
              {prefs.map((p) => (
                <tr key={p.kind} className="border-t border-edge">
                  <td className="px-2 py-3">
                    <p className="font-medium">{p.label}</p>
                    {p.hint && <p className="text-xs text-muted-foreground">{p.hint}</p>}
                  </td>
                  <td className="px-2 py-3 text-center">
                    {p.popupOnly ? (
                      <span className="text-muted-foreground" aria-label="Not in the bell">
                        —
                      </span>
                    ) : (
                      <Switch checked={p.bell} disabled={p.bellLocked || busy === p.kind} onCheckedChange={(v) => change(p.kind, { bell: v })} aria-label={`${p.label}: in the bell`} />
                    )}
                  </td>
                  <td className="px-2 py-3 text-center">
                    <Switch
                      checked={p.popup && (p.bell || p.popupOnly)}
                      disabled={busy === p.kind || (!p.bell && !p.popupOnly)}
                      onCheckedChange={(v) => change(p.kind, { popup: v })}
                      aria-label={`${p.label}: pop-up`}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">Email notifications are coming soon.</p>
    </div>
  )
}
