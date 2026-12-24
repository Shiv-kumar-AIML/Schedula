import { useState, type FormEvent } from 'react'
import { Copy, UserPlus, X } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { apiErrorMessage } from '@/lib/utils'
import type { MeetingDetail, MeetingGuest } from '@/types/meeting'
import { Button } from '@/components/ui/button'
import FormField from '@/components/shared/FormField'

// Guests from outside the company (D43). Everyone invited sees their names; only the organiser
// invites or removes them, and sees each guest's personal link once, right after inviting.

type Errors = Partial<Record<'name' | 'email' | 'form', string>>

export default function GuestList({ meeting, canInvite, onChanged }: { meeting: MeetingDetail; canInvite: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [errors, setErrors] = useState<Errors>({})
  const [saving, setSaving] = useState(false)
  const [created, setCreated] = useState<{ name: string; link: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  if (!canInvite && meeting.guests.length === 0) return null

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const next: Errors = {}
    if (!name.trim()) next.name = 'Enter the guest’s name'
    else if (name.trim().length > 80) next.name = 'Keep the name under 80 characters'
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) next.email = 'Enter a valid email'
    setErrors(next)
    if (Object.keys(next).length) return
    setSaving(true)
    try {
      const { data } = await api.post<{ guest: MeetingGuest; link: string }>(`/meetings/${encodeURIComponent(meeting.id)}/guests`, { name: name.trim(), email: email.trim() || null })
      setCreated({ name: data.guest.name, link: data.link })
      setName('')
      setEmail('')
      setOpen(false)
      onChanged()
    } catch (err) {
      setErrors({ form: apiErrorMessage(err, 'Could not invite the guest.') })
    } finally {
      setSaving(false)
    }
  }

  const copy = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link)
      toast.success('Link copied. Send it to your guest.')
    } catch {
      toast.error('Couldn’t copy — select the link and copy it.')
    }
  }

  const remove = async (g: MeetingGuest) => {
    setBusy(g.id)
    try {
      await api.delete(`/meetings/${encodeURIComponent(meeting.id)}/guests/${encodeURIComponent(g.id)}`)
      toast.success(`${g.name} removed. Their link no longer works.`)
      onChanged()
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not remove the guest.'))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="mt-5 border-t border-border pt-4">
      <h3 className="text-sm font-semibold">Guests</h3>
      <p className="mb-2 text-xs text-muted-foreground">People from outside the company. They see the video, not the chat.</p>
      {meeting.guests.length > 0 && (
        <ul className="mb-3 space-y-2">
          {meeting.guests.map((g) => (
            <li key={g.id} className="flex items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate">
                {g.name}
                {g.email && <span className="text-muted-foreground"> · {g.email}</span>}
              </span>
              {g.joined && <span className="rounded-md bg-mint/15 px-1.5 text-2xs font-semibold text-mint">Joined</span>}
              {canInvite && (
                <Button size="icon-sm" variant="ghost" aria-label={`Remove ${g.name}`} disabled={busy === g.id} onClick={() => remove(g)}>
                  <X />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {created && (
        <div className="mb-3 rounded-xl bg-brand-soft p-3 text-sm" role="status">
          <p className="font-medium text-brand-text">Link for {created.name}</p>
          <p className="mt-1 text-xs text-muted-foreground">Copy it now — for safety it isn’t shown again. They can join once the meeting has started.</p>
          <div className="mt-2 flex items-center gap-2">
            <input id="guest-link" readOnly value={created.link} onFocus={(e) => e.currentTarget.select()} className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1 text-xs" />
            <Button size="sm" onClick={() => copy(created.link)}>
              <Copy /> Copy
            </Button>
          </div>
        </div>
      )}
      {canInvite &&
        (open ? (
          <form onSubmit={submit} className="space-y-3" noValidate>
            <FormField id="guest-name" label="Name" value={name} maxLength={80} onChange={(e) => (setName(e.target.value), setErrors((x) => ({ ...x, name: undefined, form: undefined })))} error={errors.name} />
            <FormField id="guest-email" label="Email (optional)" type="email" value={email} onChange={(e) => (setEmail(e.target.value), setErrors((x) => ({ ...x, email: undefined, form: undefined })))} error={errors.email} />
            {errors.form && <p className="text-xs text-destructive">{errors.form}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={saving}>
                Create link
              </Button>
            </div>
          </form>
        ) : (
          <Button size="sm" variant="outline" onClick={() => (setCreated(null), setOpen(true))}>
            <UserPlus /> Invite a guest
          </Button>
        ))}
    </div>
  )
}
