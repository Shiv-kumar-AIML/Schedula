import type { ReactNode } from 'react'
import LazyOrb from '@/components/pimon/orb/LazyOrb'
import Wordmark from '@/components/shared/Wordmark'
import ThemeToggle from '@/components/shared/ThemeToggle'

export default function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_1.1fr]">
      <div className="flex flex-col px-4 py-6 sm:px-10">
        <div className="flex items-center justify-between gap-3">
          <Wordmark />
          <ThemeToggle />
        </div>
        <div className="flex flex-1 items-center justify-center py-10">
          <div className="w-full max-w-sm">
            <h1 className="text-3xl md:text-4xl">{title}</h1>
            <p className="mt-2 mb-8 text-muted-foreground">{subtitle}</p>
            {children}
          </div>
        </div>
      </div>

      {/* The orb keeps the auth pages in the same world as the landing page. */}
      <div className="relative hidden flex-col items-center justify-center gap-6 overflow-hidden border-l-2 border-edge bg-block-1 p-10 lg:flex">
        {/* A faint dot grid behind the orb: the bento "paper". */}
        <div aria-hidden className="absolute inset-0 opacity-40 [background-image:radial-gradient(var(--edge)_1px,transparent_1px)] [background-size:22px_22px]" />
        <LazyOrb mood="idle" ring className="relative aspect-[4/3] w-[min(90%,34rem)]" />
        <div className="tile-4 bento relative max-w-sm bg-card p-5 text-center">
          <p className="font-heading text-lg font-extrabold">“Kal AI team ke saath 30 min ki meeting set karo.”</p>
          <p className="mt-2 text-sm text-muted-foreground">Pimon checks everyone’s calendar, finds the time and asks before sending the invite.</p>
        </div>
      </div>
    </div>
  )
}
