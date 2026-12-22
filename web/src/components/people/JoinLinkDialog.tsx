import { useEffect, useState, type FormEvent } from 'react'
import { Check, Copy, Link2, Users } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { copyText, formatDay } from '@/lib/employees'
import { apiErrorMessage, cn } from '@/lib/utils'
import { useAuth } from '@/contexts/AuthContext'
import type { JoinLink } from '@/types/employee'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import FormField from '@/components/shared/FormField'

// A join link works for at most 3 days (D37).
const DURATIONS = [1, 2, 3]

/**
 * A company join link (D37): one link HR posts in the company group. Anyone on the company domain
 * who opens it joins, adds their own job details and team, and shows up in People to review.
 * Mount it only while open.
 */
export default function JoinLinkDialog({ onOpenChange, onChanged }: { onOpenChange: (open: boolean) => void; onChanged: () => void }) {
  const { me } = useAuth()
  const company = me?.organization?.name ?? 'the company'
  const domain = me?.organization?.emailDomain ?? null
  const [links, setLinks] = useState<JoinLink[] | null>(null)
  const [label, setLabel] = useState('')
  const [days, setDays] = useState(3)
  const [cap, setCap] = useState('')
  const [errors, setErrors] = useState<{ label?: string; cap?: string }>({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [made, setMade] = useState<{ label: string; url: string; expiresAt: string } | null>(null)
  const [copied, setCopied] = useState<'link' | 'message' | null>(null)

  const loadLinks = () =>
    api
      .get<{ links: JoinLink[] }>('/employees/join-links')
      .then((r) => setLinks(r.data.links))
      .catch(() => setLinks([]))

  useEffect(() => {
    let live = true
    api
      .get<{ links: JoinLink[] }>('/employees/join-links')
      .then((r) => live && setLinks(r.data.links))
      .catch(() => live && setLinks([]))
    return () => {
      live = false
    }
  }, [])

  const message = made
    ? `Join ${company} on Skedula: ${made.url}\nSign in with your ${domain ? `@${domain} ` : ''}work email, then add your employee ID, team and manager. Link works until ${formatDay(made.expiresAt.slice(0, 10), { day: 'numeric', month: 'short' })}.`
    : ''

  const create = async (event: FormEvent) => {
    event.preventDefault()
    const e: typeof errors = {}
    const maxUses = cap.trim() ? Number(cap) : null
    if (cap.trim() && (!Number.isInteger(maxUses) || maxUses! < 1 || maxUses! > 5000)) e.cap = 'A whole number from 1 to 5000, or leave it empty.'
    setErrors(e)
    if (Object.values(e).some(Boolean)) return
    setSaving(true)
    try {
      const { data } = await api.post<{ link: { label: string; expiresAt: string }; url: string }>('/employees/join-links', {
        label: label.trim() || undefined,
        expiresInDays: days,
        maxUses,
      })
      setMade({ label: data.link.label, url: data.url, expiresAt: data.link.expiresAt })
      setCopied(null)
      void loadLinks()
      onChanged()
    } catch (err) {
      setFormError(apiErrorMessage(err, 'Could not make the link.'))
    } finally {
      setSaving(false)
    }
  }

  const copy = async (what: 'link' | 'message') => {
    if (!made) return
    if (await copyText(what === 'link' ? made.url : message)) {
      setCopied(what)
      toast.success(what === 'link' ? 'Link copied' : 'Message copied — paste it in your group')
    } else toast.error('Copy didn’t work — select it and copy.')
  }

  const stop = async (link: JoinLink) => {
    try {
      await api.delete(`/employees/join-links/${encodeURIComponent(link.id)}`)
      setLinks((l) => l?.filter((x) => x.id !== link.id) ?? l)
      toast.success('Link stopped. People who joined stay.')
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not stop the link.'))
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl [&>*]:min-w-0">
        <DialogHeader>
          <DialogTitle>Company join link</DialogTitle>
          <DialogDescription>
            One link for your whole team. Post it in your group: everyone {domain ? `with an @${domain} email ` : ''}who opens it joins, adds their own employee ID, team and manager, and appears in People for you to check.
          </DialogDescription>
        </DialogHeader>

        {made ? (
          <div className="space-y-4">
            <p className="text-sm font-semibold">“{made.label}” is ready</p>
            <div className="flex items-center gap-2 rounded-lg border border-edge bg-muted p-2">
              <code className="min-w-0 flex-1 truncate text-xs">{made.url}</code>
              <Button size="sm" onClick={() => copy('link')}>
                {copied === 'link' ? <Check /> : <Copy />} {copied === 'link' ? 'Copied' : 'Copy link'}
              </Button>
            </div>
            <div className="space-y-1.5">
              <Label>Message for your group</Label>
              <p className="rounded-lg border border-edge bg-card p-3 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{message}</p>
              <Button size="sm" variant="outline" onClick={() => copy('message')}>
                {copied === 'message' ? <Check /> : <Copy />} Copy message
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">This link isn’t shown again. Lost it? Stop it below and make a new one.</p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => (setMade(null), setLabel(''), setCap(''))}>
                Make another
              </Button>
              <Button onClick={() => onOpenChange(false)}>Done</Button>
            </div>
          </div>
        ) : (
          <form onSubmit={create} noValidate className="space-y-4">
            <FormField id="jl-label" label="Name (optional)" placeholder="e.g. Engineering — Jan batch" autoFocus value={label} error={errors.label} onChange={(e) => (setLabel(e.target.value), setErrors((x) => ({ ...x, label: undefined })))} />
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="jl-days">Works for</Label>
                <NativeSelect id="jl-days" value={String(days)} onChange={(e) => setDays(Number(e.target.value))}>
                  {DURATIONS.map((d) => (
                    <NativeSelectOption key={d} value={String(d)}>
                      {d === 1 ? '1 day' : `${d} days`}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="jl-cap">Max people</Label>
                <Input id="jl-cap" inputMode="numeric" placeholder="No limit" value={cap} aria-invalid={!!errors.cap} onChange={(e) => (setCap(e.target.value.replace(/\D/g, '')), setErrors((x) => ({ ...x, cap: undefined })))} />
              </div>
            </div>
            {errors.cap && <p className="text-xs text-destructive">{errors.cap}</p>}
            <p className="text-xs text-muted-foreground">Everyone joins as a member and adds their own position and team. Give anyone a bigger role later in Settings → People &amp; roles.</p>
            {formError && <p className="text-sm font-medium text-destructive">{formError}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                <Link2 /> {saving ? 'Making…' : 'Make link'}
              </Button>
            </div>
          </form>
        )}

        <section className="space-y-2 border-t border-edge pt-4" aria-label="Open join links">
          <h3 className="text-xs font-bold tracking-wide text-muted-foreground uppercase">Open links</h3>
          {!links ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : links.length === 0 ? (
            <p className="text-sm text-muted-foreground">No open links.</p>
          ) : (
            <ul className="space-y-2">
              {links.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-edge bg-card p-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{l.label ?? 'Join link'}</p>
                    <p className="text-xs text-muted-foreground">
                      <Users className="mr-1 inline size-3" />
                      {l.useCount}
                      {l.maxUses ? ` of ${l.maxUses}` : ''} joined · until {formatDay(l.expiresAt.slice(0, 10), { day: 'numeric', month: 'short' })}
                      {l.createdBy ? ` · by ${l.createdBy}` : ''}
                    </p>
                  </div>
                  {l.waitingForReview > 0 && <span className={cn('rounded-md bg-rose/15 px-2 py-0.5 text-[11px] font-semibold text-rose-text')}>{l.waitingForReview} to review</span>}
                  <Button size="sm" variant="ghost" onClick={() => stop(l)}>
                    Stop
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </DialogContent>
    </Dialog>
  )
}
