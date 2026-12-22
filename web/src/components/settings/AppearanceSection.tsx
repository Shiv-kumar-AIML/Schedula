import { Monitor, Moon, Sun } from 'lucide-react'
import { setThemeChoice, useThemeChoice, type ThemeChoice } from '@/lib/theme'
import { cn } from '@/lib/utils'
import SectionTitle from './SectionTitle'

const CHOICES: {
  value: ThemeChoice
  label: string
  icon: typeof Sun
  hint: string
}[] = [
  { value: 'light', label: 'Light', icon: Sun, hint: 'Always light' },
  { value: 'dark', label: 'Dark', icon: Moon, hint: 'Always dark' },
  {
    value: 'system',
    label: 'Match device',
    icon: Monitor,
    hint: 'Follows your system setting',
  },
]

/** Light, dark or follow the device. Saved in this browser only. */
export default function AppearanceSection() {
  const choice = useThemeChoice()
  return (
    <div>
      <SectionTitle title="Appearance">Saved in this browser.</SectionTitle>
      <div role="radiogroup" aria-label="Theme" className="grid gap-3 sm:grid-cols-3">
        {CHOICES.map(({ value, label, icon: Icon, hint }) => {
          const on = choice === value
          return (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setThemeChoice(value)}
              className={cn('bento bento-press flex items-center gap-3 p-4 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50', on && 'ring-2 ring-brand')}
            >
              <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-lg', on ? 'bg-brand-soft text-brand-text' : 'bg-muted text-muted-foreground')}>
                <Icon className="size-5" />
              </span>
              <span className="min-w-0">
                <span className="block font-semibold">{label}</span>
                <span className="block text-xs text-muted-foreground">{hint}</span>
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
