import { useEffect, useState } from 'react'
import { useChatStore } from '@/store/useChatStore'
import { firstName } from '@/lib/chatFormat'

/** Names of the people typing in a conversation right now (entries expire after ~4 s). */
export function useTypingNames(conversationId: string | null) {
  const typing = useChatStore((s) => (conversationId ? s.typing[conversationId] : undefined))
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!typing || !Object.keys(typing).length) return
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [typing])
  return Object.values(typing ?? {})
    .filter((t) => t.until > now)
    .map((t) => firstName(t.name))
}

export const typingSentence = (names: string[]) =>
  names.length === 1 ? `${names[0]} is typing` : names.length === 2 ? `${names[0]} and ${names[1]} are typing` : 'Several people are typing'

export function TypingDots({ className }: { className?: string }) {
  return (
    <span className={className} aria-hidden>
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="inline-block size-1.5 animate-bounce rounded-full bg-mint"
          style={{ animationDelay: `${i * 140}ms`, animationDuration: '1s', marginRight: i < 2 ? 3 : 0 }}
        />
      ))}
    </span>
  )
}

export default function TypingIndicator({ conversationId }: { conversationId: string }) {
  const names = useTypingNames(conversationId)
  return (
    <div className="flex h-6 items-center gap-2 px-1 text-xs text-muted-foreground" aria-live="polite">
      {names.length > 0 && (
        <>
          <TypingDots />
          <span>{typingSentence(names)}…</span>
        </>
      )}
    </div>
  )
}
