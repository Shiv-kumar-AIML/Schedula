import api from '@/lib/api'
import { CALENDAR_CHANGED_EVENT } from '@/components/calendar/entryDraft'
import type { ApprovalReveal, PimonApproval } from '@/types/pimon'

// Confirm or cancel something Pimon proposed (docs/06 "Approval flow"), from the Pimon page or
// from a chat. The API runs it once, as the person who asked.

export interface Decision {
  approval: PimonApproval
  reveal: ApprovalReveal | null
}

export type DecideFn = (id: string, decision: 'approve' | 'reject') => Promise<Decision>

export async function decideApproval(id: string, decision: 'approve' | 'reject', onUpdate: (approval: PimonApproval) => void): Promise<Decision> {
  try {
    const { data } = await api.post<{ approval: PimonApproval; reveal?: ApprovalReveal }>(`/approvals/${encodeURIComponent(id)}/${decision}`)
    onUpdate(data.approval)
    // Something was added: an open Calendar page reloads.
    if (data.approval.status === 'APPROVED' && data.approval.action.startsWith('calendar')) window.dispatchEvent(new CustomEvent(CALENDAR_CHANGED_EVENT))
    return { approval: data.approval, reveal: data.reveal ?? null }
  } catch (err) {
    // 409/410 still carry the approval's real state (expired, already decided, no longer valid).
    const body = (err as { response?: { data?: { approval?: PimonApproval } } }).response?.data
    if (body?.approval) onUpdate(body.approval)
    throw err
  }
}
