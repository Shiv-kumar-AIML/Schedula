import { useState } from 'react'
import { Download, ExternalLink } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { FILE_KIND_LABEL, attachmentUrl, fileKind, fileSize } from '@/lib/chatFormat'
import type { ChatAttachment } from '@/types/chat'
import FileIcon from './FileIcon'

export function FileCard({ file, className }: { file: ChatAttachment; className?: string }) {
  return (
    <div className={cn('group/file flex w-full max-w-sm items-center gap-3 rounded-xl border-[1.5px] border-edge bg-card p-2.5 pr-2 shadow-[0_2px_0_var(--pop)] transition-colors hover:border-brand', className)}>
      <FileIcon mimeType={file.mimeType} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={file.fileName}>
          {file.fileName}
        </p>
        <p className="text-xs text-muted-foreground">
          {FILE_KIND_LABEL[fileKind(file.mimeType)]} · {fileSize(file.sizeBytes)}
        </p>
      </div>
      <Button
        nativeButton={false}
        variant="ghost"
        size="icon"
        render={<a href={attachmentUrl(file, true)} download={file.fileName} aria-label={`Download ${file.fileName}`} />}
      >
        <Download />
      </Button>
    </div>
  )
}

function ImageLightbox({ image, onClose }: { image: ChatAttachment | null; onClose: () => void }) {
  return (
    <Dialog open={!!image} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-[min(92vw,1100px)] gap-3 border-border/80 bg-scrim/95 p-3 sm:max-w-[min(92vw,1100px)]">
        {image && (
          <>
            <DialogTitle className="truncate pr-8 text-sm font-medium">{image.fileName}</DialogTitle>
            <img src={attachmentUrl(image)} alt={image.fileName} className="max-h-[75vh] w-full rounded-lg object-contain" />
            <div className="flex justify-end gap-2">
              <Button nativeButton={false} variant="outline" render={<a href={attachmentUrl(image)} target="_blank" rel="noopener noreferrer" />}>
                <ExternalLink /> Open
              </Button>
              <Button nativeButton={false} render={<a href={attachmentUrl(image, true)} download={image.fileName} />}>
                <Download /> Download
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** Images as a tidy grid (click to enlarge), everything else as file cards. */
export default function Attachments({ files }: { files: ChatAttachment[] }) {
  const [open, setOpen] = useState<ChatAttachment | null>(null)
  if (!files.length) return null
  const images = files.filter((f) => f.mimeType.startsWith('image/'))
  const others = files.filter((f) => !f.mimeType.startsWith('image/'))
  return (
    <div className="mt-1.5 space-y-1.5">
      {images.length > 0 && (
        <div className={cn('max-w-md gap-1.5', images.length > 1 ? 'grid grid-cols-2' : 'flex')}>
          {images.map((image) => (
            <button
              key={image.id}
              type="button"
              onClick={() => setOpen(image)}
              className="group/img relative overflow-hidden rounded-xl border-[1.5px] border-edge bg-muted shadow-[0_2px_0_var(--pop)] focus-visible:ring-3 focus-visible:ring-brand/40"
              aria-label={`Open ${image.fileName}`}
            >
              <img
                src={attachmentUrl(image)}
                alt={image.fileName}
                loading="lazy"
                className={cn(
                  'transition-transform duration-300 group-hover/img:scale-[1.02]',
                  // A grid crops to squares; a single image keeps its own shape and size.
                  images.length > 1 ? 'aspect-square w-full object-cover' : 'block h-auto max-h-80 w-auto max-w-full min-w-16 object-contain',
                )}
              />
            </button>
          ))}
        </div>
      )}
      {others.map((file) => (
        <FileCard key={file.id} file={file} />
      ))}
      <ImageLightbox image={open} onClose={() => setOpen(null)} />
    </div>
  )
}
