import { Moon, Sun } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { setThemeChoice, useResolvedTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'

/** One click flips light ↔ dark (and from then on overrides the system setting). */
export default function ThemeToggle({ className }: { className?: string }) {
  const mode = useResolvedTheme()
  const next = mode === 'dark' ? 'light' : 'dark'
  return (
    <Button
      variant="ghost"
      size="icon"
      className={cn('shrink-0', className)}
      onClick={() => setThemeChoice(next)}
      aria-label={`Switch to ${next} mode`}
      title={`Switch to ${next} mode`}
    >
      {mode === 'dark' ? <Sun /> : <Moon />}
    </Button>
  )
}
