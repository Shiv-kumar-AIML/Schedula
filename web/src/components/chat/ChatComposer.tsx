import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type Ref } from 'react'
import { ArrowUp, AtSign, CornerUpLeft, Paperclip, Smile, X } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { cn, apiErrorMessage } from '@/lib/utils'
import { fileSize } from '@/lib/chatFormat'
import { sendTyping } from '@/lib/socket'
import { useChatStore } from '@/store/useChatStore'
import type { ChatAttachment, ChatMessage, ConversationSummary } from '@/types/chat'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import LazyOrb from '@/components/pimon/orb/LazyOrb'
import FileIcon from './FileIcon'
import { EmojiGrid } from './MessageItem'

const MAX_FILE_BYTES = 25 * 1024 * 1024
const MAX_FILES = 10
const TYPING_EVERY_MS = 2500
const PIMON_MENTION_TEST = /(^|\s)@pimon\b/i

interface Upload {
  key: string
  file: File
  progress: number
  preview: string | null
  attachment: ChatAttachment | null
  error: string | null
}

/** The "@…" being typed just before the caret, when it could become "@Pimon". */
const mentionAt = (text: string, caret: number) => {
  const token = /(?:^|\s)@([a-z]*)$/i.exec(text.slice(0, caret))?.[1]
  return token !== undefined && token.length < 'pimon'.length && 'pimon'.startsWith(token.toLowerCase()) ? token : null
}

export interface ComposerHandle {
  addFiles: (files: File[]) => void
  /** Puts "@Pimon …" in the box, ready to finish and send. */
  askPimon: (text?: string) => void
  focus: () => void
}

interface Props {
  conversation: ConversationSummary
  placeholder: string
  replyTo: ChatMessage | null
  onCancelReply: () => void
  // Up arrow in an empty box edits your last message.
  onEditLast: () => void
  handle?: Ref<ComposerHandle>
}

function UploadChip({ upload, onRemove }: { upload: Upload; onRemove: () => void }) {
  const done = !!upload.attachment
  return (
    <div className={cn('group/up relative flex items-center gap-2.5 overflow-hidden rounded-lg border bg-muted/50 p-1.5 pr-8', upload.error && 'border-destructive/60')}>
      {upload.preview ? (
        <img src={upload.preview} alt="" className="size-10 rounded-md object-cover" />
      ) : (
        <FileIcon mimeType={upload.file.type || 'application/octet-stream'} className="size-10" />
      )}
      <div className="min-w-0 max-w-40">
        <p className="truncate text-xs font-medium" title={upload.file.name}>
          {upload.file.name}
        </p>
        <p className={cn('text-2xs', upload.error ? 'text-destructive' : 'text-muted-foreground')}>
          {upload.error ?? (done ? fileSize(upload.file.size) : `Uploading ${Math.round(upload.progress * 100)}%`)}
        </p>
      </div>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${upload.file.name}`}
        className="absolute top-1 right-1 flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground"
      >
        <X className="size-3.5" />
      </button>
      {!done && !upload.error && (
        <span className="absolute inset-x-0 bottom-0 h-0.5 bg-border">
          <span className="block h-full bg-pimon-gradient transition-[width]" style={{ width: `${Math.max(4, upload.progress * 100)}%` }} />
        </span>
      )}
    </div>
  )
}

export default function ChatComposer({ conversation, placeholder, replyTo, onCancelReply, onEditLast, handle }: Props) {
  const draft = useChatStore((s) => s.drafts[conversation.id] ?? '')
  const setDraft = useChatStore((s) => s.setDraft)
  const send = useChatStore((s) => s.send)
  const [uploads, setUploads] = useState<Upload[]>([])
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [mention, setMention] = useState<string | null>(null)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const lastTyping = useRef(0)
  // Mirrors `uploads` so addFiles can count without a state updater (updaters must stay pure —
  // StrictMode runs them twice, which would start every upload twice).
  const uploadsRef = useRef<Upload[]>([])
  useEffect(() => {
    uploadsRef.current = uploads
  }, [uploads])

  // Switching conversations: drop half-finished uploads (they were for the old one).
  useEffect(() => {
    uploadsRef.current.forEach((u) => u.preview && URL.revokeObjectURL(u.preview))
    uploadsRef.current = []
    setUploads([])
    textarea.current?.focus()
  }, [conversation.id])

  useEffect(() => {
    const el = textarea.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`
  }, [draft])

  useEffect(() => {
    if (replyTo) textarea.current?.focus()
  }, [replyTo])

  const uploadOne = useCallback(
    async (upload: Upload) => {
      const form = new FormData()
      form.append('file', upload.file)
      try {
        const { data } = await api.post<{ attachment: ChatAttachment }>(`/chat/conversations/${encodeURIComponent(conversation.id)}/attachments`, form, {
          onUploadProgress: (e) => setUploads((list) => list.map((u) => (u.key === upload.key ? { ...u, progress: e.total ? e.loaded / e.total : 0 } : u))),
        })
        setUploads((list) => list.map((u) => (u.key === upload.key ? { ...u, progress: 1, attachment: data.attachment } : u)))
      } catch (err) {
        setUploads((list) => list.map((u) => (u.key === upload.key ? { ...u, error: apiErrorMessage(err, 'Upload failed') } : u)))
      }
    },
    [conversation.id],
  )

  const addFiles = useCallback(
    (files: File[]) => {
      if (!files.length) return
      const room = MAX_FILES - uploadsRef.current.length
      if (files.length > room) toast.error(`Up to ${MAX_FILES} files per message.`)
      const accepted: Upload[] = []
      for (const file of files.slice(0, Math.max(0, room))) {
        if (file.size > MAX_FILE_BYTES) {
          toast.error(`${file.name} is over 25 MB.`)
          continue
        }
        accepted.push({
          key: `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`,
          file,
          progress: 0,
          preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
          attachment: null,
          error: null,
        })
      }
      if (!accepted.length) return
      uploadsRef.current = [...uploadsRef.current, ...accepted]
      setUploads((current) => [...current, ...accepted])
      accepted.forEach((u) => void uploadOne(u))
      textarea.current?.focus()
    },
    [uploadOne],
  )

  // Where the caret goes after text is put in for the person. Set as soon as React has written the
  // new text, before the next keystroke, so fast typing never lands in the wrong place.
  const caretAfter = useRef<number | null>(null)
  const placeCaret = (at: number) => {
    caretAfter.current = at
    // The text may already be the same (nothing to render): make sure the box is ready to type in.
    textarea.current?.focus()
  }
  useLayoutEffect(() => {
    if (caretAfter.current === null) return
    textarea.current?.setSelectionRange(caretAfter.current, caretAfter.current)
    caretAfter.current = null
  }, [draft])

  const askPimon = useCallback(
    (text = '') => {
      const current = useChatStore.getState().drafts[conversation.id] ?? ''
      const next = PIMON_MENTION_TEST.test(current) ? current : `@Pimon ${text || current}`
      placeCaret(next.length)
      setDraft(conversation.id, next)
      setMention(null)
    },
    [conversation.id, setDraft],
  )

  useImperativeHandle(handle, () => ({ addFiles, askPimon, focus: () => textarea.current?.focus() }), [addFiles, askPimon])

  const removeUpload = (key: string) => {
    const gone = uploadsRef.current.find((u) => u.key === key)
    if (gone?.preview) URL.revokeObjectURL(gone.preview)
    uploadsRef.current = uploadsRef.current.filter((u) => u.key !== key)
    setUploads((list) => list.filter((u) => u.key !== key))
  }

  const uploading = uploads.some((u) => !u.attachment && !u.error)
  const ready = uploads.filter((u) => u.attachment).map((u) => u.attachment!)
  const canSend = !uploading && (draft.trim().length > 0 || ready.length > 0)

  const submit = () => {
    if (!canSend) return
    const body = draft.trim()
    void send(conversation.id, { body, attachments: ready, replyTo })
    setDraft(conversation.id, '')
    uploads.forEach((u) => u.preview && URL.revokeObjectURL(u.preview))
    uploadsRef.current = []
    setUploads([])
    onCancelReply()
  }

  const onChange = (value: string, caret: number) => {
    setDraft(conversation.id, value)
    setMention(mentionAt(value, caret))
    const now = Date.now()
    if (value.trim() && now - lastTyping.current > TYPING_EVERY_MS) {
      lastTyping.current = now
      sendTyping(conversation.id)
    }
  }

  const pickPimon = () => {
    const el = textarea.current
    const caret = el?.selectionStart ?? draft.length
    const before = draft.slice(0, caret).replace(/@[a-z]*$/i, '@Pimon ')
    placeCaret(before.length)
    setDraft(conversation.id, before + draft.slice(caret).replace(/^\s+/, ''))
    setMention(null)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mention !== null && (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) && !event.nativeEvent.isComposing) {
      event.preventDefault()
      return pickPimon()
    }
    if (mention !== null && event.key === 'Escape') return setMention(null)
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submit()
    } else if (event.key === 'Escape' && replyTo) {
      onCancelReply()
    } else if (event.key === 'ArrowUp' && !draft && !uploads.length) {
      event.preventDefault()
      onEditLast()
    }
  }

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...event.clipboardData.files]
    if (files.length) {
      event.preventDefault()
      addFiles(files)
    }
  }

  const insertEmoji = (emoji: string) => {
    const el = textarea.current
    const start = el?.selectionStart ?? draft.length
    const end = el?.selectionEnd ?? draft.length
    placeCaret(start + emoji.length)
    setDraft(conversation.id, draft.slice(0, start) + emoji + draft.slice(end))
    setEmojiOpen(false)
  }

  return (
    <div className="@container relative mx-auto w-full max-w-4xl px-4 pb-4 md:px-6">
      {mention !== null && (
        <div className="absolute inset-x-4 bottom-full z-20 mb-1 max-w-sm rounded-xl border border-edge bg-popover p-1 shadow-[var(--shadow-2)] md:inset-x-6" role="listbox" aria-label="Mention">
          <button
            type="button"
            role="option"
            aria-selected
            // Keep the caret in the box: the choice is put where you were typing.
            onMouseDown={(e) => e.preventDefault()}
            onClick={pickPimon}
            className="flex w-full items-center gap-3 rounded-lg bg-muted px-2.5 py-2 text-left"
          >
            <LazyOrb still className="size-9 shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold">Pimon</span>
              <span className="block text-xs text-muted-foreground">Find a time, start a call, give a task, or ask</span>
            </span>
            <kbd className="hidden rounded border border-edge px-1.5 font-sans text-2xs text-muted-foreground sm:inline">Tab</kbd>
          </button>
        </div>
      )}
      <div
        className={cn(
          'rounded-2xl border border-edge bg-card shadow-[var(--shadow-1)] transition-[border-color,box-shadow]',
          'focus-within:border-brand focus-within:shadow-[0_0_0_3px_var(--brand-soft)]',
        )}
      >
        {replyTo && (
          <div className="flex items-center gap-2 border-b border-border px-3 py-2 text-xs">
            <CornerUpLeft className="size-3.5 shrink-0 text-mint" />
            <span className="shrink-0 text-muted-foreground">Replying to</span>
            <span className="shrink-0 font-medium">{replyTo.kind === 'PIMON' ? 'Pimon' : replyTo.author.name}</span>
            <span className="min-w-0 truncate text-muted-foreground">{replyTo.body || (replyTo.attachments[0] ? `📎 ${replyTo.attachments[0].fileName}` : '')}</span>
            <button type="button" onClick={onCancelReply} aria-label="Cancel reply" className="ml-auto rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground">
              <X className="size-3.5" />
            </button>
          </div>
        )}

        {uploads.length > 0 && (
          <div className="flex flex-wrap gap-2 px-3 pt-3">
            {uploads.map((u) => (
              <UploadChip key={u.key} upload={u} onRemove={() => removeUpload(u.key)} />
            ))}
          </div>
        )}

        <textarea
          ref={textarea}
          value={draft}
          onChange={(e) => onChange(e.target.value, e.target.selectionStart)}
          onBlur={() => setMention(null)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          rows={1}
          maxLength={4000}
          placeholder={placeholder}
          aria-label="Message"
          className="block max-h-[200px] min-h-12 w-full resize-none bg-transparent px-4 pt-3 pb-1 text-sm leading-relaxed outline-none placeholder:text-muted-foreground"
        />

        <div className="flex items-center gap-1 px-2 pb-2">
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              addFiles([...(e.target.files ?? [])])
              e.target.value = ''
            }}
          />
          <Button variant="ghost" size="icon" aria-label="Attach files" title="Attach files" onClick={() => fileInput.current?.click()}>
            <Paperclip />
          </Button>
          <Popover open={emojiOpen} onOpenChange={setEmojiOpen}>
            <PopoverTrigger render={<Button variant="ghost" size="icon" aria-label="Emoji" title="Emoji" />}>
              <Smile />
            </PopoverTrigger>
            <PopoverContent align="start" side="top" className="w-auto p-2">
              <EmojiGrid onPick={insertEmoji} />
            </PopoverContent>
          </Popover>
          <Button variant="ghost" size="sm" className="text-brand-text" title="Ask Pimon in this chat" onClick={() => askPimon()}>
            <AtSign /> Pimon
          </Button>
          <span className="ml-auto hidden pr-2 text-2xs text-muted-foreground @lg:inline">
            <kbd className="font-sans">Enter</kbd> to send · <kbd className="font-sans">Shift + Enter</kbd> for a new line
          </span>
          <Button size="icon-lg" className="ml-auto rounded-xl @lg:ml-0" onClick={submit} disabled={!canSend} aria-label={uploading ? 'Uploading…' : 'Send'}>
            <ArrowUp />
          </Button>
        </div>
      </div>
    </div>
  )
}
