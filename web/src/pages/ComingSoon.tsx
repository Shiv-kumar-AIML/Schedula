import { Hammer } from 'lucide-react'
import PageHeader from '@/components/shared/PageHeader'

export default function ComingSoon({ title }: { title: string }) {
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title={title} />
      <div className="flex flex-col items-center rounded-xl border border-dashed bg-card px-6 py-16 text-center">
        <Hammer className="mb-3 size-8 text-muted-foreground" />
        <p className="font-medium">{title} is coming soon</p>
        <p className="mt-1 max-w-sm text-sm text-muted-foreground">This module is planned in the Skedula roadmap. Pimon will be able to work with it once it ships.</p>
      </div>
    </div>
  )
}
