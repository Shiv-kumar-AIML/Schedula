import { Hammer } from 'lucide-react'
import PageHeader from '@/components/shared/PageHeader'

// An unbuilt module (lib/navigation.ts `comingSoon`): says what will be here, never fake data.
export default function ComingSoon({ title, promise }: { title: string; promise?: string }) {
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title={title} />
      <div className="tile-1 bento flex flex-col items-center px-6 py-16 text-center">
        <Hammer className="mb-3 size-8 text-brand-text" />
        <p className="text-lg font-bold">{title} is being built</p>
        <p className="mt-1 max-w-md text-sm text-muted-foreground">{promise ?? 'This module is on the Skedula roadmap. Pimon will work with it once it ships.'}</p>
      </div>
    </div>
  )
}
