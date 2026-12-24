import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Check, ExternalLink, FolderOpen, LogOut, MessageSquare, Pencil, UserPlus, X } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { apiErrorMessage, cn } from '@/lib/utils'
import { conversationTitle, fileSize, listTime } from '@/lib/chatFormat'
import { useChatStore } from '@/store/useChatStore'
import type { ConversationSummary, SharedFile } from '@/types/chat'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ConversationAvatar, PersonAvatar } from './ChatAvatar'
import { attachmentUrl } from '@/lib/chatFormat'
import FileIcon from './FileIcon'
import NewChatDialog from './NewChatDialog'

function Files({ conversationId }: { conversationId: string }) {
  const [files, setFiles] = useState<SharedFile[] | null>(null)
  const messageCount = useChatStore((s) => s.threads[conversationId]?.messages.length ?? 0)

  useEffect(() => {
    let alive = true
    api
      .get<{ files: SharedFile[] }>(`/chat/conversations/${encodeURIComponent(conversationId)}/files`)
      .then(({ data }) => alive && setFiles(data.files))
      .catch(() => alive && setFiles([]))
    return () => {
      alive = false
    }
  }, [conversationId, messageCount])

  if (!files) return <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12 rounded-lg" />)}</div>
  if (!files.length)
    return (
      <div className="rounded-xl border border-dashed border-edge/50 p-6 text-center">
        <FolderOpen className="mx-auto size-6 text-muted-foreground" />
        <p className="mt-2 text-sm font-medium">No files yet</p>
        <p className="mt-1 text-xs text-muted-foreground">Files shared in this chat show up here.</p>
      </div>
    )
  return (
    <ul className="space-y-1">
      {files.map((file) => (
        <li key={file.id}>
          <a
            href={attachmentUrl(file, !file.mimeType.startsWith('image/'))}
            target={file.mimeType.startsWith('image/') ? '_blank' : undefined}
            rel="noopener noreferrer"
            download={file.mimeType.startsWith('image/') ? undefined : file.fileName}
            className="flex items-center gap-3 rounded-lg p-2 hover:bg-muted/60"
          >
            {file.mimeType.startsWith('image/') ? (
              <img src={attachmentUrl(file)} alt="" loading="lazy" className="size-10 shrink-0 rounded-lg border object-cover" />
            ) : (
              <FileIcon mimeType={file.mimeType} />
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{file.fileName}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {file.sharedBy?.name ?? 'Someone'} · {listTime(file.createdAt)} · {fileSize(file.sizeBytes)}
              </span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  )
}

function RenameGroup({ conversation, onDone }: { conversation: ConversationSummary; onDone: () => void }) {
  const upsert = useChatStore((s) => s.upsertConversation)
  const [title, setTitle] = useState(conversation.title ?? '')
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!title.trim()) return
    try {
      const { data } = await api.patch<{ conversation: ConversationSummary }>(`/chat/conversations/${encodeURIComponent(conversation.id)}`, { title: title.trim() })
      upsert(data.conversation)
      onDone()
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Couldn’t rename the group.'))
    }
  }
  return (
    <form onSubmit={save} className="mt-3 flex w-full gap-1.5">
      <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} autoFocus aria-label="Group name" className="h-10" />
      <Button size="icon" type="submit" aria-label="Save name">
        <Check />
      </Button>
      <Button size="icon" variant="ghost" type="button" onClick={onDone} aria-label="Cancel">
        <X />
      </Button>
    </form>
  )
}

export default function DetailsPanel({ conversation, className }: { conversation: ConversationSummary; className?: string }) {
  const members = useChatStore((s) => s.members[conversation.id])
  const online = useChatStore((s) => s.online)
  const myId = useChatStore((s) => s.myId)
  const navigate = useNavigate()
  const [renaming, setRenaming] = useState(false)
  const [adding, setAdding] = useState(false)

  const openDirect = async (userId: string) => {
    try {
      const { data } = await api.post<{ conversation: ConversationSummary }>('/chat/conversations/direct', { userId })
      useChatStore.getState().upsertConversation(data.conversation)
      navigate(`/app/chat/${data.conversation.id}`)
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Couldn’t open the chat.'))
    }
  }

  const leave = async () => {
    if (!window.confirm('Leave this group? You’ll lose access to its messages and files.')) return
    try {
      await api.post(`/chat/conversations/${encodeURIComponent(conversation.id)}/leave`)
      await useChatStore.getState().loadConversations()
      navigate('/app/chat')
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Couldn’t leave the group.'))
    }
  }

  const onlineCount = (members ?? []).filter((m) => online[m.userId]).length

  return (
    <div className={cn('flex h-full min-h-0 flex-col', className)}>
      <div className="flex flex-col items-center border-b border-border px-5 pt-6 pb-5 text-center">
        <ConversationAvatar conversation={conversation} size="xl" />
        {renaming ? (
          <RenameGroup conversation={conversation} onDone={() => setRenaming(false)} />
        ) : (
          <h2 className="mt-3 flex items-center gap-1.5 font-heading text-lg font-semibold">
            {conversationTitle(conversation)}
            {conversation.kind === 'GROUP' && (
              <button type="button" onClick={() => setRenaming(true)} aria-label="Rename group" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
                <Pencil className="size-3.5" />
              </button>
            )}
          </h2>
        )}
        <p className="mt-1 text-xs text-muted-foreground">
          {conversation.kind === 'TEAM'
            ? conversation.team?.description || 'Team chat'
            : conversation.kind === 'DIRECT'
              ? conversation.members[0]?.email
              : `${conversation.memberCount} people`}
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {conversation.kind === 'TEAM' && conversation.team && (
            <Button nativeButton={false} size="sm" variant="outline" render={<Link to={`/app/teams/${conversation.team.id}`} />}>
              <ExternalLink /> Team page
            </Button>
          )}
          {conversation.kind === 'MEETING' && conversation.meeting && (
            <Button nativeButton={false} size="sm" variant="outline" render={<Link to={`/app/meetings/${conversation.meeting.id}`} />}>
              <ExternalLink /> Meeting page
            </Button>
          )}
          {conversation.kind === 'GROUP' && (
            <>
              <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
                <UserPlus /> Add people
              </Button>
              <Button size="sm" variant="ghost" onClick={leave}>
                <LogOut /> Leave
              </Button>
            </>
          )}
        </div>
      </div>

      <Tabs defaultValue="members" className="min-h-0 flex-1 gap-0">
        <TabsList className="mx-4 mt-3 grid w-auto grid-cols-2">
          <TabsTrigger value="members">Members{members ? ` · ${members.length}` : ''}</TabsTrigger>
          <TabsTrigger value="files">Files</TabsTrigger>
        </TabsList>
        <TabsContent value="members" className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          {!members ? (
            <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-11 rounded-lg" />)}</div>
          ) : (
            <>
              <p className="px-2 pb-2 text-xs text-muted-foreground">{onlineCount} online</p>
              <ul className="space-y-0.5">
                {[...members]
                  .sort((a, b) => Number(!!online[b.userId]) - Number(!!online[a.userId]))
                  .map((m) => (
                    <li key={m.userId} className="group/m flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-muted/50">
                      <PersonAvatar person={m} presence />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 truncate text-sm font-medium">
                          {m.name}
                          {m.userId === myId && <span className="text-xs font-normal text-muted-foreground">(you)</span>}
                          {m.role === 'LEAD' && <span className="rounded-full border border-edge bg-brand-soft px-1.5 text-2xs font-bold text-brand-text">Lead</span>}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">{m.isActive === false ? 'No longer in the company' : m.email}</span>
                      </span>
                      {m.userId !== myId && conversation.kind !== 'DIRECT' && m.isActive !== false && (
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          className="opacity-0 group-hover/m:opacity-100 focus-visible:opacity-100"
                          onClick={() => openDirect(m.userId)}
                          aria-label={`Message ${m.name}`}
                        >
                          <MessageSquare />
                        </Button>
                      )}
                    </li>
                  ))}
              </ul>
            </>
          )}
        </TabsContent>
        <TabsContent value="files" className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          <Files conversationId={conversation.id} />
        </TabsContent>
      </Tabs>

      {conversation.kind === 'GROUP' && (
        <NewChatDialog open={adding} onOpenChange={setAdding} addTo={conversation} exclude={(members ?? []).map((m) => m.userId)} />
      )}
    </div>
  )
}
