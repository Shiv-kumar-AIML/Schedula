import { FileArchive, FileImage, FileSpreadsheet, FileText, Presentation, FileType2, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { fileKind, type FileKind } from '@/lib/chatFormat'

const ICONS: Record<FileKind, LucideIcon> = {
  image: FileImage,
  pdf: FileType2,
  document: FileText,
  spreadsheet: FileSpreadsheet,
  presentation: Presentation,
  archive: FileArchive,
  text: FileText,
}

// Tints from the palette: documents read blue, sheets mint, slides brand, PDFs a soft warm.
const TINTS: Record<FileKind, string> = {
  image: 'text-mint bg-mint/10 border-mint/25',
  pdf: 'text-rose bg-rose/10 border-rose/25',
  document: 'text-sky bg-sky/10 border-sky/25',
  spreadsheet: 'text-mint bg-mint/10 border-mint/25',
  presentation: 'text-brand bg-brand/10 border-brand/25',
  archive: 'text-muted-foreground bg-muted border-border',
  text: 'text-muted-foreground bg-muted border-border',
}

export default function FileIcon({ mimeType, className }: { mimeType: string; className?: string }) {
  const kind = fileKind(mimeType)
  const Icon = ICONS[kind]
  return (
    <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-lg border', TINTS[kind], className)}>
      <Icon className="size-5" />
    </span>
  )
}
