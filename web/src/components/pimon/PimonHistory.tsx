import { useMemo, useState, type FormEvent } from 'react'
import { Check, MessageSquarePlus, MoreHorizontal, Pencil, Search, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { usePimonStore } from '@/store/usePimonStore'
import { apiErrorMessage, cn } from '@/lib/utils'
import type { PimonConversation } from '@/types/pimon'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { PimonMark } from './ChatMessage'

// Today / Yesterday / Previous 7 days / Older — by when the conversation was last used.
const GROUPS = ['Today', 'Yesterday', 'Previous 7 days', 'Older'] as const
const groupOf = (iso: string): (typeof GROUPS)[number] => {
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  const day = new Date(iso)
  day.setHours(0, 0, 0, 0)
  const ago = Math.round((start.getTime() - day.getTime()) / 86_400_000)
  return ago <= 0 ? 'Today' : ago === 1 ? 'Yesterday' : ago < 7 ? 'Previous 7 days' : 'Older'
}

const titleOf = (c: PimonConversation) => c.title?.trim() || 'Untitled conversation'

function Row({ conversation, active, onOpen, onDelete }: { conversation: PimonConversation; active: boolean; onOpen: () => void; onDelete: () => void }) {
  const rename = usePimonStore((s) => s.renameConversation)
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(titleOf(conversation))

  const save = async (event?: FormEvent) => {
    event?.preventDefault()
    const next = title.trim()
    if (!next || next === titleOf(conversation)) return setEditing(false)
    try {
      await rename(conversation.id, next)
      setEditing(false)
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Couldn’t rename the conversation.'))
    }
  }

  if (editing) {
    return (
      <form onSubmit={save} className="flex items-center gap-1 rounded-[10px] border-[1.5px] border-brand bg-card p-1">
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && setEditing(false)}
          maxLength={100}
          autoFocus
          aria-label="Conversation name"
          className="h-8 border-0 bg-transparent px-2 focus-visible:ring-0"
        />
        <Button type="submit" size="icon-xs" aria-label="Save name">
          <Check />
        </Button>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Cancel" onClick={() => setEditing(false)}>
          <X />
        </Button>
      </form>
    )
  }

  return (
    <div
      className={cn(
        'group relative flex items-center rounded-[10px] border-[1.5px] transition-colors',
        active ? 'border-edge bg-brand-soft shadow-[0_2px_0_var(--pop)]' : 'border-transparent hover:bg-muted',
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-current={active ? 'page' : undefined}
        className={cn('min-w-0 flex-1 truncate py-2 pr-1 pl-3 text-left text-sm', active ? 'font-semibold text-foreground' : 'text-muted-foreground group-hover:text-foreground')}
        title={titleOf(conversation)}
      >
        {titleOf(conversation)}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              className="mr-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100"
              aria-label={`Options for ${titleOf(conversation)}`}
            />
          }
        >
          <MoreHorizontal />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-40">
          <DropdownMenuItem
            onClick={() => {
              setTitle(titleOf(conversation))
              setEditing(true)
            }}
          >
            <Pencil /> Rename
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={onDelete}>
            <Trash2 /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

/** "Delete this conversation?" — used by the history list and the conversation header. */
export function DeleteConversationDialog({ conversation, onClose }: { conversation: PimonConversation | null; onClose: () => void }) {
  const deleteConversation = usePimonStore((s) => s.deleteConversation)
  const [deleting, setDeleting] = useState(false)

  const confirm = async () => {
    if (!conversation) return
    setDeleting(true)
    try {
      await deleteConversation(conversation.id)
      toast.success('Conversation deleted')
      onClose()
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Couldn’t delete the conversation.'))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <Dialog open={!!conversation} onOpenChange={(open) => !open && !deleting && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Delete this conversation?</DialogTitle>
          <DialogDescription>“{conversation ? titleOf(conversation) : ''}” and all its messages will be removed. This can’t be undone.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={deleting}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={confirm} disabled={deleting}>
            <Trash2 /> {deleting ? 'Deleting…' : 'Delete'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export { titleOf as conversationTitleOf }

/** Pimon's conversation history: search, grouped by day, rename and delete. */
export default function PimonHistory({ onNavigate, className }: { onNavigate?: () => void; className?: string }) {
  const conversations = usePimonStore((s) => s.conversations)
  const activeId = usePimonStore((s) => s.activeConversationId)
  const openConversation = usePimonStore((s) => s.openConversation)
  const [query, setQuery] = useState('')
  const [confirming, setConfirming] = useState<PimonConversation | null>(null)

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase()
    const shown = conversations.filter((c) => !q || titleOf(c).toLowerCase().includes(q))
    return GROUPS.map((label) => ({ label, items: shown.filter((c) => groupOf(c.updated_at) === label) })).filter((g) => g.items.length)
  }, [conversations, query])

  return (
    <div className={cn('flex h-full min-h-0 flex-col', className)}>
      <div className="flex items-center gap-2.5 px-4 pt-5 pb-3">
        <PimonMark className="size-8" />
        <div className="min-w-0 flex-1">
          <p className="font-heading text-lg leading-tight font-extrabold">Pimon</p>
          <p className="text-xs text-muted-foreground">Your AI assistant</p>
        </div>
      </div>
      <div className="space-y-2.5 px-4 pb-3">
        <Button
          className="w-full justify-center"
          onClick={() => {
            void openConversation(null)
            onNavigate?.()
          }}
        >
          <MessageSquarePlus /> New conversation
        </Button>
        {conversations.length > 4 && (
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search conversations" aria-label="Search conversations" className="h-9 pl-9" />
          </div>
        )}
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-4" aria-label="Pimon conversations">
        {conversations.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">Your conversations with Pimon will be listed here.</p>
        ) : groups.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">Nothing matches that.</p>
        ) : (
          groups.map((group) => (
            <div key={group.label} className="mb-3">
              <p className="px-2 pt-2 pb-1.5 text-[11px] font-bold tracking-wider text-muted-foreground/80 uppercase">{group.label}</p>
              <div className="space-y-0.5">
                {group.items.map((c) => (
                  <Row
                    key={c.id}
                    conversation={c}
                    active={c.id === activeId}
                    onOpen={() => {
                      void openConversation(c.id)
                      onNavigate?.()
                    }}
                    onDelete={() => setConfirming(c)}
                  />
                ))}
              </div>
            </div>
          ))
        )}
      </nav>

      <DeleteConversationDialog conversation={confirming} onClose={() => setConfirming(null)} />
    </div>
  )
}
