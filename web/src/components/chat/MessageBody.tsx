import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { cn } from '@/lib/utils'
import { PIMON_MENTION, isEmojiOnly } from '@/lib/chatFormat'

// What people type: light markdown (bold, italics, `code`, lists, quotes, links), never raw
// HTML (react-markdown's default). Line breaks are kept as typed.
const ALLOWED = ['p', 'strong', 'em', 'del', 'code', 'pre', 'a', 'ul', 'ol', 'li', 'blockquote', 'br']

const components: Components = {
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="font-semibold underline underline-offset-2">
      {children}
    </a>
  ),
}

export default function MessageBody({ text, className, onBrand }: { text: string; className?: string; onBrand?: boolean }) {
  if (isEmojiOnly(text)) return <p className={cn('text-4xl leading-tight', className)}>{text}</p>
  return (
    <div
      className={cn(
        'text-sm leading-relaxed break-words',
        // On your own (brand-blue) bubble everything is white; elsewhere links take the brand colour.
        onBrand ? 'text-primary-foreground [&_code]:bg-primary-foreground/15 [&_strong]:text-primary-foreground' : 'text-foreground [&_a]:text-brand-text [&_code]:bg-muted [&_strong]:text-foreground',
        '[&_p]:whitespace-pre-wrap [&_p+p]:mt-2 [&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_li::marker]:text-current',
        '[&_strong]:font-bold [&_code]:rounded [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs',
        '[&_pre]:my-1.5 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:border [&_pre]:bg-scrim/60 [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0',
        '[&_blockquote]:border-l-4 [&_blockquote]:border-current/40 [&_blockquote]:pl-3 [&_blockquote]:opacity-85',
        className,
      )}
    >
      <ReactMarkdown remarkPlugins={[remarkGfm]} allowedElements={ALLOWED} unwrapDisallowed components={components}>
        {text.replace(PIMON_MENTION, '$1**@Pimon**')}
      </ReactMarkdown>
    </div>
  )
}
