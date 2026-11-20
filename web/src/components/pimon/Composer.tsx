import { useCallback, useEffect, useRef, type FormEvent, type KeyboardEvent } from 'react'
import { ArrowUp, Mic, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useSpeechInput } from '@/hooks/useSpeechInput'
import { cn } from '@/lib/utils'

interface ComposerProps {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  disabled?: boolean
  placeholder?: string
  autoFocus?: boolean
  className?: string
}

// Pimon's input: Enter sends, Shift+Enter breaks a line, the mic dictates into the box.
export default function Composer({ value, onChange, onSubmit, disabled, placeholder = 'Ask Pimon…', autoFocus, className }: ComposerProps) {
  const textarea = useRef<HTMLTextAreaElement>(null)
  const onTranscript = useCallback((text: string) => onChange(text), [onChange])
  const speech = useSpeechInput(onTranscript)

  // Grow with the text up to ~6 lines.
  useEffect(() => {
    const el = textarea.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`
  }, [value])

  const submit = (event?: FormEvent) => {
    event?.preventDefault()
    if (!value.trim() || disabled) return
    speech.stop()
    onSubmit()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) submit(event)
  }

  return (
    <div className={className}>
      <form
        onSubmit={submit}
        className={cn(
          'flex items-end gap-2 rounded-xl border-[1.5px] border-edge bg-card p-2 shadow-[0_3px_0_var(--pop)] transition-[box-shadow,border-color] focus-within:border-brand focus-within:shadow-[0_3px_0_var(--brand)]',
          speech.listening && 'border-mint',
        )}
      >
        <textarea
          ref={textarea}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          rows={1}
          maxLength={4000}
          autoFocus={autoFocus}
          placeholder={speech.listening ? 'Listening…' : placeholder}
          aria-label="Message Pimon"
          className="min-h-10 flex-1 resize-none bg-transparent px-2.5 py-2 text-[15px] outline-none placeholder:text-muted-foreground"
        />
        {speech.supported && (
          <Button
            type="button"
            variant="ghost"
            size="icon-lg"
            onClick={speech.listening ? speech.stop : speech.start}
            aria-label={speech.listening ? 'Stop dictation' : 'Dictate'}
            aria-pressed={speech.listening}
            className={cn(speech.listening && 'text-mint')}
          >
            {speech.listening ? <Square className="fill-current" /> : <Mic />}
          </Button>
        )}
        <Button type="submit" size="icon-lg" disabled={!value.trim() || disabled} aria-label="Send">
          <ArrowUp />
        </Button>
      </form>
      {speech.error && <p className="mt-1.5 px-1 text-xs text-destructive">{speech.error}</p>}
    </div>
  )
}
