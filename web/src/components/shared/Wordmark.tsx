import { Link } from 'react-router-dom'
import { cn } from '@/lib/utils'

export default function Wordmark({ small, to = '/' }: { small?: boolean; to?: string }) {
  return (
    <Link to={to} className="inline-flex items-center gap-2 rounded-md">
      <img src="/favicon.svg" alt="" className={small ? 'size-6' : 'size-8'} />
      <span className={cn('font-heading font-semibold tracking-[-0.02em] text-foreground', small ? 'text-base' : 'text-xl')}>Skedula</span>
    </Link>
  )
}
