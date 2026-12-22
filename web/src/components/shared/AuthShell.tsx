import type { ReactNode } from 'react'
import LazyOrb from '@/components/pimon/orb/LazyOrb'
import Wordmark from '@/components/shared/Wordmark'
import ThemeToggle from '@/components/shared/ThemeToggle'

export default function AuthShell({
  title,
  subtitle,
  children,
  greeting,
}: {
  title: string
  subtitle: string
  children: ReactNode
  // Replaces the right half's sample request with Pimon saying hello (the joining link).
  greeting?: string
}) {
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

      {/* Design screen 02: the right half sells what's waiting inside — Pimon's orb and one request. */}
      <div className="relative hidden flex-col items-center justify-center overflow-hidden border-l border-edge bg-[linear-gradient(180deg,var(--block-4),transparent_75%)] p-10 text-center lg:flex">
        <LazyOrb mood="idle" className="aspect-square w-[min(40%,11rem)]" />
        {greeting ? (
          <p className="mt-7 max-w-sm text-xl leading-snug font-semibold tracking-[-0.01em]">“{greeting}”</p>
        ) : (
          <>
            <p className="mt-7 max-w-sm text-2xl leading-snug font-bold tracking-[-0.02em]">“Kal AI team ke saath 30 min ki meeting set karo.”</p>
            <p className="mt-3 max-w-sm text-muted-foreground">Pimon reads everyone’s calendar, stays inside working hours and asks before it books.</p>
          </>
        )}
      </div>
    </div>
  )
}
