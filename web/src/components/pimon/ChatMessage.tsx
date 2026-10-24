import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { cn } from '@/lib/utils'
import type { PimonToolActivity } from '@/types/pimon'
import ToolActivity from './ToolActivity'

// A small static orb mark for Pimon's turns (the live 3D orb lives in the page header).
export function PimonMark({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn('size-7 shrink-0 rounded-full', className)}
      style={{
        background: 'radial-gradient(circle at 35% 30%, var(--cyan), var(--electric) 40%, var(--violet) 75%)',
        boxShadow: '0 0 18px -2px color-mix(in oklch, var(--violet) 70%, transparent)',
      }}
    />
  )
}

export default function ChatMessage({
  role,
  content,
  tools,
  streaming,
}: {
  role: 'user' | 'assistant'
  content: string
  tools?: PimonToolActivity[]
  streaming?: boolean
}) {
  if (role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-xl rounded-br-sm bg-secondary px-4 py-2.5 text-[15px] whitespace-pre-wrap">{content}</div>
      </div>
    )
  }
  return (
    <div className="flex gap-3">
      <PimonMark className="mt-0.5" />
      <div className="min-w-0 max-w-[88%] flex-1">
        {tools && tools.length > 0 && <ToolActivity items={tools} compact />}
        <div
          className={cn(
            'text-[15px] leading-relaxed text-foreground/95',
            '[&_p]:my-2 [&_p:first-child]:mt-0 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5',
            '[&_strong]:font-semibold [&_strong]:text-foreground [&_a]:text-cyan [&_a]:underline [&_code]:rounded [&_code]:bg-muted [&_code]:px-1',
            '[&_li::marker]:text-violet',
          )}
        >
          {/* Model markdown renders without raw HTML (react-markdown's default). */}
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
          {streaming && <span className="ml-0.5 inline-block h-4 w-[2px] translate-y-0.5 animate-pulse bg-cyan" />}
        </div>
      </div>
    </div>
  )
}
