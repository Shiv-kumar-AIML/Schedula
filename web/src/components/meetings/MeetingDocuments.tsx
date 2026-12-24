import { useCallback, useEffect, useRef, useState } from 'react'
import { Download, FileText, Loader2, Paperclip, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import api from '@/lib/api'
import { documentUrl } from '@/lib/meetingFormat'
import { fileSize } from '@/lib/chatFormat'
import { apiErrorMessage, cn } from '@/lib/utils'
import { MEETINGS_CHANGED_EVENT, type MeetingDocument } from '@/types/meeting'
import { Button } from '@/components/ui/button'

// A meeting's documents (D44, docs/08): PDFs, Word, PowerPoint and text files that Pimon answers
// from. Only the organiser and attendees see them — never guests.

const ACCEPT = '.pdf,.docx,.pptx,.txt,.md,.csv,application/pdf,text/plain,text/markdown,text/csv'
const MAX_BYTES = 20 * 1024 * 1024

function statusText(d: MeetingDocument) {
  if (d.status === 'PROCESSING') return 'Pimon is reading it…'
  if (d.status === 'FAILED') return d.failureReason ?? 'Pimon couldn’t read this file.'
  return [d.pageCount ? `${d.pageCount} ${d.pageCount === 1 ? 'page' : 'pages'}` : null, fileSize(d.sizeBytes), `added by ${d.uploadedBy.name}`].filter(Boolean).join(' · ')
}

export default function MeetingDocuments({ meetingId, canAdd, className }: { meetingId: string; canAdd: boolean; className?: string }) {
  const [docs, setDocs] = useState<MeetingDocument[] | null>(null)
  const [uploading, setUploading] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const path = `/meetings/${encodeURIComponent(meetingId)}/documents`

  const load = useCallback(
    () =>
      api
        .get<{ documents: MeetingDocument[] }>(path)
        .then(({ data }) => setDocs(data.documents))
        .catch(() => setDocs((d) => d ?? [])),
    [path],
  )

  useEffect(() => {
    void load()
    const onChanged = (e: Event) => {
      const p = (e as CustomEvent<{ id: string; documents?: boolean }>).detail
      if (p?.id === meetingId && p.documents) void load()
    }
    window.addEventListener(MEETINGS_CHANGED_EVENT, onChanged)
    return () => window.removeEventListener(MEETINGS_CHANGED_EVENT, onChanged)
  }, [load, meetingId])

  // The push says when reading finishes; this is only a fallback if the socket is down.
  const reading = docs?.some((d) => d.status === 'PROCESSING')
  useEffect(() => {
    if (!reading) return
    const t = window.setInterval(() => void load(), 8000)
    return () => window.clearInterval(t)
  }, [reading, load])

  const add = async (file: File) => {
    if (file.size > MAX_BYTES) return toast.error('Documents can be up to 20 MB.')
    const form = new FormData()
    form.append('file', file)
    setUploading(true)
    try {
      const { data } = await api.post<{ document: MeetingDocument }>(path, form)
      setDocs((d) => [...(d ?? []).filter((x) => x.id !== data.document.id), data.document])
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not add the document.'))
    } finally {
      setUploading(false)
      if (input.current) input.current.value = ''
    }
  }

  const remove = async (d: MeetingDocument) => {
    try {
      await api.delete(`${path}/${encodeURIComponent(d.id)}`)
      setDocs((list) => list?.filter((x) => x.id !== d.id) ?? null)
      toast.success(`${d.fileName} removed. Pimon won’t use it any more.`)
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not remove the document.'))
    }
  }

  return (
    <section className={cn('space-y-3', className)} aria-labelledby={`docs-h-${meetingId}`}>
      <div className="flex items-center gap-2">
        <h2 id={`docs-h-${meetingId}`} className="flex-1 font-semibold">
          Documents
        </h2>
        {canAdd && (
          <>
            <input ref={input} id="meeting-document-file" type="file" accept={ACCEPT} className="sr-only" onChange={(e) => e.target.files?.[0] && void add(e.target.files[0])} />
            <Button size="sm" variant="outline" disabled={uploading || (docs?.length ?? 0) >= 20} onClick={() => input.current?.click()}>
              {uploading ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : <Paperclip />} {uploading ? 'Adding…' : 'Add a document'}
            </Button>
          </>
        )}
      </div>
      {docs === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : docs.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Add a file, and Pimon can answer questions from it. Guests never see it.
        </p>
      ) : (
        <ul className="space-y-2">
          {docs.map((d) => (
            <li key={d.id} className="flex items-start gap-2.5 rounded-xl bg-muted/50 px-3 py-2" data-status={d.status}>
              <FileText className={cn('mt-0.5 size-4 shrink-0', d.status === 'FAILED' ? 'text-destructive' : 'text-brand-text')} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{d.fileName}</p>
                <p className={cn('text-xs', d.status === 'FAILED' ? 'text-destructive' : 'text-muted-foreground')} aria-live="polite">
                  {d.status === 'PROCESSING' && <Loader2 className="mr-1 inline size-3 animate-spin motion-reduce:animate-none" aria-hidden />}
                  {statusText(d)}
                </p>
              </div>
              <Button size="icon-sm" variant="ghost" nativeButton={false} aria-label={`Download ${d.fileName}`} render={<a href={documentUrl(meetingId, d.id)} download={d.fileName} />}>
                <Download />
              </Button>
              {d.canRemove && (
                <Button size="icon-sm" variant="ghost" aria-label={`Remove ${d.fileName}`} onClick={() => void remove(d)}>
                  <Trash2 />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
