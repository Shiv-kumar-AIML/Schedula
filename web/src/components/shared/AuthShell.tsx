import type { ReactNode } from 'react'
import LazyOrb from '@/components/pimon/orb/LazyOrb'
import Wordmark from '@/components/shared/Wordmark'

export default function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_1.1fr]">
      <div className="flex flex-col px-4 py-6 sm:px-10">
        <Wordmark />
        <div className="flex flex-1 items-center justify-center py-10">
          <div className="w-full max-w-sm">
            <h1 className="text-3xl font-semibold tracking-[-0.025em]">{title}</h1>
            <p className="mt-2 mb-8 text-muted-foreground">{subtitle}</p>
            {children}
          </div>
        </div>
      </div>

      {/* The orb keeps the auth pages in the same world as the landing page. */}
      <div className="relative hidden items-center justify-center overflow-hidden border-l border-border/60 bg-sidebar lg:flex">
        <div aria-hidden className="absolute top-1/4 right-[-20%] h-[30rem] w-[30rem] rounded-full bg-electric/15 blur-[120px]" />
        <LazyOrb mood="idle" className="aspect-square w-[min(70%,30rem)]" />
      </div>
    </div>
  )
}
