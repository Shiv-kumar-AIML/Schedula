import { memo, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Ban, Check, CheckCheck, Clock, Copy, CornerUpLeft, MoreHorizontal, Pencil, RotateCw, SmilePlus, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn, apiErrorMessage } from '@/lib/utils'
import { EMOJI_PALETTE, QUICK_REACTIONS, firstName, fullTimestamp, isEmojiOnly, timeOfDay } from '@/lib/chatFormat'
import { useChatStore } from '@/store/useChatStore'
import type { ChatMessage, Reaction } from '@/types/chat'
import { PersonAvatar } from './ChatAvatar'
import LazyOrb from '@/components/pimon/orb/LazyOrb'
import CallCard from './CallCard'
import MessageBody from './MessageBody'
import PimonBubble from './PimonBubble'
import Attachments from './Attachments'

export function EmojiGrid({ onPick, className }: { onPick: (emoji: string) => void; className?: string }) {
  return (
    <div className={cn('grid grid-cols-8 gap-0.5', className)} role="listbox" aria-label="Emoji">
      {EMOJI_PALETTE.map((emoji) => (
        <button
          key={emoji}
          type="button"
          role="option"
          aria-selected={false}
          onClick={() => onPick(emoji)}
          className="flex size-8 items-center justify-center rounded-md text-lg transition-transform hover:scale-110 hover:bg-muted"
        >
          {emoji}
        </button>
      ))}
    </div>
  )
}

function ReactionChip({ reaction, mine, names, onToggle }: { reaction: Reaction; mine: boolean; names: string; onToggle: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            onClick={onToggle}
            aria-pressed={mine}
            aria-label={`${reaction.emoji} ${reaction.count}, ${mine ? 'remove your reaction' : 'react'}`}
            className={cn(
              'inline-flex h-7 items-center gap-1 rounded-full border px-2 text-xs font-semibold tabular-nums transition-colors',
              mine ? 'border-brand bg-brand-soft text-brand-text' : 'border-edge bg-card text-muted-foreground hover:border-brand hover:text-foreground',
            )}
          />
        }
      >
        <span className="text-sm leading-none">{reaction.emoji}</span>
        {reaction.count}
      </TooltipTrigger>
      <TooltipContent>{names}</TooltipContent>
    </Tooltip>
  )
}

interface Props {
  message: ChatMessage
  // A follow-up from the same person within a few minutes: no avatar or name row.
  continued: boolean
  mine: boolean
  // Groups and channels label others' messages with their name; a direct message doesn't need to.
  showNames: boolean
  canModerate: boolean
  editing: boolean
  highlighted: boolean
  nameOf: (userId: string) => string
  seenLabel?: string | null
  onReply: (message: ChatMessage) => void
  onEdit: (message: ChatMessage | null) => void
  onJumpTo: (messageId: string) => void
}

function MessageItem({ message, continued, mine, showNames, canModerate, editing, highlighted, nameOf, seenLabel, onReply, onEdit, onJumpTo }: Props) {
  const { edit, remove, react, retry, discard } = useChatStore.getState()
  const myId = useChatStore((s) => s.myId)
  const [draft, setDraft] = useState(message.body)
  const [pickerOpen, setPickerOpen] = useState(false)
  const editor = useRef<HTMLTextAreaElement>(null)
  const pending = message.status === 'sending'
  const failed = message.status === 'failed'
  const fromPimon = message.kind === 'PIMON'
  // Pimon's replies and call cards have their own look; once deleted they read like any message.
  const special = message.kind !== 'TEXT' && !message.deleted
  const canDelete = message.author.userId === myId || canModerate

  useEffect(() => {
    if (!editing) return
    setDraft(message.body)
    const el = editor.current
    if (el) {
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    }
  }, [editing, message.body])

  useEffect(() => {
    const el = editor.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`
  }, [draft, editing])

  const saveEdit = async () => {
    const body = draft.trim()
    if (!body || body === message.body) return onEdit(null)
    try {
      await edit(message, body)
      onEdit(null)
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Couldn’t save the edit.'))
    }
  }

  const onEditorKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape') onEdit(null)
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void saveEdit()
    }
  }

  const toggleReaction = (emoji: string) => {
    setPickerOpen(false)
    react(message, emoji).catch((err) => toast.error(apiErrorMessage(err, 'Couldn’t react.')))
  }

  const confirmDelete = async () => {
    const what = fromPimon ? 'Pimon’s reply' : mine ? 'this message' : `${message.author.name}’s message`
    if (!window.confirm(`Delete ${what} for everyone?`)) return
    try {
      await remove(message)
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Couldn’t delete the message.'))
    }
  }

  const copy = async () => {
    await navigator.clipboard.writeText(message.body).catch(() => {})
    toast.success('Copied')
  }

  const showToolbar = !message.deleted && !pending && !failed && !editing && message.pimon?.status !== 'PENDING'

  const emojiOnly = !message.deleted && !message.replyTo && isEmojiOnly(message.body)
  const hasBubble = editing || message.deleted || !!message.body || !!message.replyTo
  const meta = (
    <span className={cn('flex items-center justify-end gap-1 text-2xs tabular-nums', mine ? 'text-primary-foreground/75' : 'text-muted-foreground')}>
      {message.editedAt && !message.deleted && <span>edited ·</span>}
      <time dateTime={message.createdAt} title={fullTimestamp(message.createdAt)}>
        {timeOfDay(message.createdAt)}
      </time>
      {mine && !message.deleted && (pending ? <Clock className="size-3" aria-label="Sending" /> : !failed && <CheckCheck className="size-3" aria-label="Sent" />)}
    </span>
  )

  return (
    <div
      id={`message-${message.id}`}
      className={cn(
        'relative flex items-start gap-2 rounded-2xl transition-colors duration-500',
        mine && 'flex-row-reverse',
        continued ? 'mt-0.5' : 'mt-4',
        highlighted && 'bg-brand/10',
      )}
    >
      {/* Others: their face at the top of each run of messages. Yours: none — they're on the right. */}
      {!mine && (
        <div className="w-8 shrink-0">
          {!continued && (fromPimon ? <LazyOrb still className="mt-4 size-8" /> : <PersonAvatar person={message.author} size="sm" className="mt-5" />)}
        </div>
      )}

      <div className={cn('group/msg relative flex min-w-0 max-w-[min(80%,38rem)] flex-col sm:max-w-[min(72%,38rem)]', mine ? 'items-end' : 'items-start')}>
        {!continued && !mine && (showNames || fromPimon) && (
          <span className={cn('mb-1 ml-1 text-xs font-bold', fromPimon ? 'text-pimon-gradient' : 'text-brand-text')}>{fromPimon ? 'Pimon' : message.author.name}</span>
        )}
        {!continued && !mine && !showNames && !fromPimon && <span className="mb-1 h-4" />}

        {special ? (
          fromPimon ? (
            <PimonBubble message={message} onJumpTo={onJumpTo} />
          ) : (
            <CallCard message={message} mine={mine} />
          )
        ) : editing ? (
          <div className="w-[min(38rem,80vw)]">
            <textarea
              ref={editor}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onEditorKey}
              rows={1}
              maxLength={4000}
              aria-label="Edit message"
              className="w-full resize-none rounded-2xl border border-brand bg-card px-3.5 py-2.5 text-sm outline-none"
            />
            <div className="mt-1.5 flex items-center justify-end gap-2 text-xs text-muted-foreground">
              <span className="hidden sm:inline">Enter to save · Esc to cancel</span>
              <Button size="xs" variant="ghost" onClick={() => onEdit(null)}>
                Cancel
              </Button>
              <Button size="xs" onClick={saveEdit}>
                <Check /> Save
              </Button>
            </div>
          </div>
        ) : emojiOnly ? (
          <div className={cn('flex flex-col', mine ? 'items-end' : 'items-start', pending && 'opacity-60')}>
            <MessageBody text={message.body} />
            {meta}
          </div>
        ) : (
          hasBubble && (
            <div
              className={cn(
                'min-w-[4.5rem] rounded-2xl border border-edge px-3.5 pt-2 pb-1.5 shadow-[var(--shadow-1)]',
                mine ? 'rounded-tr-md bg-brand text-primary-foreground' : 'rounded-tl-md bg-card',
                message.deleted && 'border-dashed bg-transparent',
                pending && 'opacity-70',
                failed && 'border-destructive/60',
              )}
            >
              {message.replyTo && !message.deleted && (
                <button
                  type="button"
                  onClick={() => onJumpTo(message.replyTo!.id)}
                  className={cn(
                    'mb-1.5 flex w-full max-w-full items-center gap-2 rounded-lg border-l-4 py-1 pr-3 pl-2 text-left text-xs',
                    mine ? 'border-primary-foreground/70 bg-primary-foreground/15 text-primary-foreground/85 hover:bg-primary-foreground/25' : 'border-brand bg-muted text-muted-foreground hover:bg-secondary',
                  )}
                >
                  <CornerUpLeft className="size-3 shrink-0" />
                  <span className={cn('shrink-0 font-bold', mine ? 'text-primary-foreground' : 'text-foreground')}>{message.replyTo.authorId === myId ? 'You' : message.replyTo.authorName}</span>
                  <span className="truncate">{message.replyTo.deleted ? 'Deleted message' : message.replyTo.snippet}</span>
                </button>
              )}
              {message.deleted ? (
                <p className={cn('flex items-center gap-1.5 text-sm italic', mine ? 'text-primary-foreground/80' : 'text-muted-foreground')}>
                  <Ban className="size-3.5" /> This message was deleted
                </p>
              ) : (
                message.body && <MessageBody text={message.body} onBrand={mine} />
              )}
              {meta}
            </div>
          )
        )}

        {!editing && !message.deleted && message.attachments.length > 0 && (
          <div className={cn('flex flex-col', mine ? 'items-end' : 'items-start', pending && 'opacity-70')}>
            <Attachments files={message.attachments} />
            {!hasBubble && <span className="mt-1">{meta}</span>}
          </div>
        )}

        {failed && (
          <p className="mt-1 flex items-center gap-2 text-xs text-destructive">
            Not sent.
            <button type="button" className="inline-flex items-center gap-1 font-medium underline-offset-2 hover:underline" onClick={() => retry(message.conversationId, message.clientId!)}>
              <RotateCw className="size-3" /> Retry
            </button>
            <button type="button" className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground" onClick={() => discard(message.conversationId, message.clientId!)}>
              <X className="size-3" /> Discard
            </button>
          </p>
        )}

        {message.reactions.length > 0 && !message.deleted && (
          <div className={cn('-mt-1 flex flex-wrap gap-1 px-2', mine && 'justify-end')}>
            {message.reactions.map((reaction) => (
              <ReactionChip
                key={reaction.emoji}
                reaction={reaction}
                mine={!!myId && reaction.userIds.includes(myId)}
                names={reaction.userIds.map((id) => (id === myId ? 'You' : firstName(nameOf(id)))).join(', ')}
                onToggle={() => toggleReaction(reaction.emoji)}
              />
            ))}
          </div>
        )}

        {seenLabel && <p className="mt-1 px-1 text-2xs text-muted-foreground">{seenLabel}</p>}

        {showToolbar && (
          <div
            className={cn(
              'absolute z-10 flex items-center gap-0.5 rounded-xl border border-edge bg-popover p-0.5 shadow-[var(--shadow-1)]',
              // Phones: above the bubble. Wider screens: beside it, so it never covers any text.
              '-top-9 sm:top-auto sm:bottom-1',
              mine ? 'right-0 sm:right-full sm:mr-2' : 'left-0 sm:left-full sm:ml-2',
              'opacity-0 transition-opacity group-hover/msg:opacity-100 focus-within:opacity-100',
              pickerOpen && 'opacity-100',
            )}
          >
            <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
              <PopoverTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Add reaction" />}>
                <SmilePlus />
              </PopoverTrigger>
              <PopoverContent align={mine ? 'end' : 'start'} className="w-auto p-2">
                <div className="mb-2 flex gap-1 border-b border-border pb-2">
                  {QUICK_REACTIONS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => toggleReaction(emoji)}
                      aria-label={`React ${emoji}`}
                      className="flex size-9 items-center justify-center rounded-full text-xl transition-transform hover:scale-110 hover:bg-muted"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
                <EmojiGrid onPick={toggleReaction} />
              </PopoverContent>
            </Popover>
            <Button variant="ghost" size="icon-sm" aria-label="Reply" onClick={() => onReply(message)}>
              <CornerUpLeft />
            </Button>
            {mine && !special && message.body && (
              <Button variant="ghost" size="icon-sm" aria-label="Edit" onClick={() => onEdit(message)}>
                <Pencil />
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="More actions" />}>
                <MoreHorizontal />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem onClick={() => onReply(message)}>
                  <CornerUpLeft /> Reply
                </DropdownMenuItem>
                {message.body && message.kind !== 'CALL' && (
                  <DropdownMenuItem onClick={copy}>
                    <Copy /> Copy text
                  </DropdownMenuItem>
                )}
                {mine && !special && message.body && (
                  <DropdownMenuItem onClick={() => onEdit(message)}>
                    <Pencil /> Edit
                  </DropdownMenuItem>
                )}
                {canDelete && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={confirmDelete}>
                      <Trash2 /> Delete
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>
    </div>
  )
}

export default memo(MessageItem)
