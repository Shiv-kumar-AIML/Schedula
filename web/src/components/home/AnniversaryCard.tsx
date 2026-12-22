import LazyOrb from '@/components/pimon/orb/LazyOrb'

/** Home on someone's work anniversary (from /auth/me, worked out in code): Pimon says thank you. */
export default function AnniversaryCard({ name, company, years }: { name: string; company: string; years: number }) {
  return (
    <section className="tile-3 bento flex items-center gap-4 p-4" aria-label="Work anniversary">
      <LazyOrb mood="done" className="aspect-square w-20 shrink-0" />
      <div className="min-w-0">
        <p className="text-lg font-semibold">
          Happy {years} year{years === 1 ? '' : 's'} at {company}, {name}!
        </p>
        <p className="text-sm text-muted-foreground">Thank you for every one of them — from Pimon and everyone at {company}.</p>
      </div>
    </section>
  )
}
