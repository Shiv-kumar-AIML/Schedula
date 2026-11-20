import { Hash } from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { avatarColor, cn, initials } from '@/lib/utils'
import { conversationTitle } from '@/lib/chatFormat'
import { useChatStore } from '@/store/useChatStore'
import type { ChatPerson, ConversationSummary } from '@/types/chat'

// Each team gets a steady colour from the brand palette, as a solid outlined tile (bento style).
const ACCENTS = ['--brand', '--rose', '--mint', '--wood-dark'] as const
const accentFor = (seed: string) => ACCENTS[[...seed].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % ACCENTS.length]!

export function teamTint(seed: string) {
  return { background: `var(${accentFor(seed)})`, color: 'var(--primary-foreground)', borderColor: 'var(--edge)' }
}

export function PresenceDot({ online, className }: { online: boolean; className?: string }) {
  return (
    <span
      aria-label={online ? 'Online' : 'Offline'}
      className={cn(
        'absolute right-0 bottom-0 block size-2.5 rounded-full ring-2 ring-card',
        online ? 'bg-mint' : 'bg-muted-foreground/50',
        className,
      )}
    />
  )
}

export function PersonAvatar({ person, size = 'md', presence, className }: { person: Pick<ChatPerson, 'name' | 'avatarUrl' | 'userId'>; size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl'; presence?: boolean; className?: string }) {
  const online = useChatStore((s) => !!s.online[person.userId])
  const sizes = { xs: 'size-5 text-[9px]', sm: 'size-7 text-[10px]', md: 'size-9 text-xs', lg: 'size-10 text-xs', xl: 'size-16 text-lg' }
  return (
    <span className={cn('relative inline-flex shrink-0', className)}>
      <Avatar className={sizes[size].split(' ')[0]}>
        {person.avatarUrl && <AvatarImage src={person.avatarUrl} alt="" referrerPolicy="no-referrer" />}
        <AvatarFallback className={cn(sizes[size].split(' ')[1], 'font-bold text-primary-foreground')} style={{ background: avatarColor(person.name) }}>
          {initials(person.name)}
        </AvatarFallback>
      </Avatar>
      {presence && <PresenceDot online={online} className={size === 'xl' ? 'size-4 ring-4' : undefined} />}
    </span>
  )
}

export function TeamGlyph({ seed, name, size = 'md', className }: { seed: string; name: string; size?: 'sm' | 'md' | 'lg' | 'xl'; className?: string }) {
  const sizes = { sm: 'size-7 rounded-md text-[10px]', md: 'size-9 rounded-lg text-xs', lg: 'size-10 rounded-lg text-sm', xl: 'size-16 rounded-2xl text-xl' }
  return (
    <span
      aria-hidden
      className={cn('relative inline-flex shrink-0 items-center justify-center border-2 font-heading font-bold', sizes[size], className)}
      style={teamTint(seed)}
    >
      {initials(name)}
      {size !== 'sm' && (
        <span className="absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full border-[1.5px] border-edge bg-card">
          <Hash className="size-2.5 text-muted-foreground" />
        </span>
      )}
    </span>
  )
}

/** The picture for a conversation: the team's glyph, the other person, or a group stack. */
export function ConversationAvatar({ conversation, size = 'md' }: { conversation: ConversationSummary; size?: 'md' | 'lg' | 'xl' }) {
  if (conversation.kind === 'TEAM') return <TeamGlyph seed={conversation.team?.id ?? conversation.id} name={conversation.title ?? '#'} size={size} />
  if (conversation.kind === 'DIRECT' && conversation.members[0]) return <PersonAvatar person={conversation.members[0]} size={size} presence />
  const [a, b] = conversation.members
  const box = size === 'xl' ? 'size-16' : size === 'lg' ? 'size-10' : 'size-9'
  if (!a) return <TeamGlyph seed={conversation.id} name={conversationTitle(conversation)} size={size} />
  // A group that's down to one other person: just their face.
  if (!b) return <PersonAvatar person={a} size={size} />
  return (
    <span className={cn('relative inline-block shrink-0', box)} aria-hidden>
      <PersonAvatar person={a} size={size === 'xl' ? 'lg' : 'sm'} className="absolute top-0 left-0" />
      <PersonAvatar person={b} size={size === 'xl' ? 'lg' : 'sm'} className="absolute right-0 bottom-0 rounded-full ring-2 ring-background" />
    </span>
  )
}
