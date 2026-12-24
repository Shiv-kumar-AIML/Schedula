import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { apiErrorMessage } from '@/lib/utils'
import { useAuth } from '@/contexts/AuthContext'
import { ROLE_LABELS, type OrganizationRole } from '@/types/auth'
import type { Person } from '@/types/team'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import SectionTitle from './SectionTitle'

/** Hand the company to someone else; you become an admin. */
function TransferDialog({ onClose }: { onClose: () => void }) {
  const { me, refreshMe } = useAuth()
  const [people, setPeople] = useState<Person[] | null>(null)
  const [userId, setUserId] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let live = true
    api.get<{ members: Person[] }>('/members').then(
      (r) => live && setPeople(r.data.members.filter((p) => p.userId !== me?.user.id)),
      (err) => live && setError(apiErrorMessage(err, 'Could not load people.')),
    )
    return () => {
      live = false
    }
  }, [me?.user.id])

  const chosen = people?.find((p) => p.userId === userId)
  const transfer = async () => {
    if (!chosen) return setError('Pick who becomes the owner.')
    setSaving(true)
    try {
      await api.post('/organization/transfer-ownership', { userId })
      toast.success(`${chosen.name} is now the owner. You’re an admin.`)
      onClose()
      await refreshMe()
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not transfer ownership.'))
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Transfer ownership</DialogTitle>
          <DialogDescription>They get everything, including closing the company. You become an admin. Only they can give it back.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="new-owner">New owner</Label>
          <NativeSelect
            id="new-owner"
            value={userId}
            aria-invalid={!!error}
            onChange={(e) => {
              setUserId(e.target.value)
              setError('')
            }}
            disabled={!people}
          >
            <NativeSelectOption value="">{people ? 'Pick a person' : 'Loading…'}</NativeSelectOption>
            {people?.map((p) => (
              <NativeSelectOption key={p.userId} value={p.userId}>
                {p.name} · {ROLE_LABELS[p.role as OrganizationRole] ?? p.role}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={transfer} disabled={saving || !chosen}>
            {saving ? 'Transferring…' : chosen ? `Make ${chosen.name} the owner` : 'Transfer'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Close the company: the owner types its name. Everyone loses access; nothing is erased. */
function CloseDialog({ onClose }: { onClose: () => void }) {
  const { me } = useAuth()
  const name = me?.organization?.name ?? ''
  const [typed, setTyped] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const matches = typed.trim().toLowerCase() === name.trim().toLowerCase()

  const close = async () => {
    if (!matches) return setError(`Type “${name}” to confirm.`)
    setSaving(true)
    try {
      const { data } = await api.post<{ organizationId: string | null }>('/organization/close', { confirmName: typed })
      // The session moved to another workspace (or none): load the app fresh, like a switch.
      window.location.assign(data.organizationId ? '/app' : '/onboarding')
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not close the company.'))
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Close {name}?</DialogTitle>
          <DialogDescription>
            Everyone, including you, loses access right away. Open invites and join links stop working. Nothing is erased: the company’s records are kept, but nobody can open them.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="close-confirm">Type the company name to confirm</Label>
          <Input
            id="close-confirm"
            value={typed}
            placeholder={name}
            autoComplete="off"
            aria-invalid={!!error}
            onChange={(e) => {
              setTyped(e.target.value)
              setError('')
            }}
          />
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={close} disabled={saving || !matches}>
            {saving ? 'Closing…' : 'Close the company'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export default function DangerSection() {
  const { me } = useAuth()
  const [open, setOpen] = useState<'transfer' | 'close' | null>(null)
  const name = me?.organization?.name ?? 'the company'
  return (
    <div>
      <SectionTitle title="Ownership & closing">Only you, the owner, see this. Nothing happens until you confirm.</SectionTitle>
      <section className="bento divide-y divide-edge border-destructive/40 px-5" aria-label="Ownership & closing">
        <div className="flex flex-wrap items-center gap-3 py-4">
          <div className="min-w-0 flex-1">
            <p className="font-semibold">Transfer ownership</p>
            <p className="text-sm text-muted-foreground">Make someone else the owner. You become an admin.</p>
          </div>
          <Button variant="outline" onClick={() => setOpen('transfer')}>
            Transfer
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-3 py-4">
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-destructive">Close {name}</p>
            <p className="text-sm text-muted-foreground">Everyone loses access. The records are kept, not erased.</p>
          </div>
          <Button variant="destructive" onClick={() => setOpen('close')}>
            Close company
          </Button>
        </div>
      </section>
      {open === 'transfer' && <TransferDialog onClose={() => setOpen(null)} />}
      {open === 'close' && <CloseDialog onClose={() => setOpen(null)} />}
    </div>
  )
}
