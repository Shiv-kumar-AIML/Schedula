import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import api from '@/lib/api'
import { apiErrorMessage } from '@/lib/utils'
import { useChatStore } from '@/store/useChatStore'
import type { ConversationSummary } from '@/types/chat'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import PeoplePicker from '@/components/people/PeoplePicker'

// Start a chat: one person → a direct message, several → a group (optionally named).
// With `addTo`, adds people to an existing group instead.
export default function NewChatDialog({
  open,
  onOpenChange,
  addTo,
  exclude = [],
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  addTo?: ConversationSummary
  exclude?: string[]
}) {
  const myId = useChatStore((s) => s.myId)
  const upsert = useChatStore((s) => s.upsertConversation)
  const loadMembers = useChatStore((s) => s.loadMembers)
  const navigate = useNavigate()
  const [selected, setSelected] = useState<string[]>([])
  const [title, setTitle] = useState('')
  const [saving, setSaving] = useState(false)

  const close = (next: boolean) => {
    if (!next) {
      setSelected([])
      setTitle('')
    }
    onOpenChange(next)
  }

  const submit = async () => {
    if (!selected.length) return
    setSaving(true)
    try {
      if (addTo) {
        await api.post(`/chat/conversations/${encodeURIComponent(addTo.id)}/members`, { userIds: selected })
        await loadMembers(addTo.id)
        toast.success(`${selected.length} ${selected.length === 1 ? 'person' : 'people'} added`)
      } else {
        const { data } =
          selected.length === 1
            ? await api.post<{ conversation: ConversationSummary }>('/chat/conversations/direct', { userId: selected[0] })
            : await api.post<{ conversation: ConversationSummary }>('/chat/conversations/group', { userIds: selected, title: title.trim() || null })
        upsert(data.conversation)
        navigate(`/app/chat/${data.conversation.id}`)
      }
      close(false)
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Couldn’t start the chat.'))
    } finally {
      setSaving(false)
    }
  }

  const group = !addTo && selected.length > 1
  const label = addTo ? `Add ${selected.length || ''}`.trim() : selected.length > 1 ? 'Create group' : 'Start chat'

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{addTo ? 'Add people to the group' : 'New message'}</DialogTitle>
          <DialogDescription>
            {addTo ? 'They’ll see the whole conversation, including earlier messages and files.' : 'Pick one colleague for a direct message, or several for a group.'}
          </DialogDescription>
        </DialogHeader>
        {open && <PeoplePicker selected={selected} onChange={setSelected} exclude={[...(myId ? [myId] : []), ...exclude]} />}
        {group && (
          <div className="space-y-1.5">
            <Label htmlFor="group-name">Group name (optional)</Label>
            <Input id="group-name" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="e.g. Launch planning" />
          </div>
        )}
        <DialogFooter>
          <Button onClick={submit} disabled={!selected.length || saving}>
            {saving ? 'One moment…' : label}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
