// Meetings as the API returns them (api/src/services/MeetingService.ts, docs/07, D42). A meeting
// is a Skedula calendar entry of kind MEETING, with RSVP, an agenda, a chat and a video room.

export type MeetingStatus = 'SCHEDULED' | 'LIVE' | 'ENDED'
export type RsvpResponse = 'PENDING' | 'ACCEPTED' | 'DECLINED'

export interface MeetingPerson {
  userId: string
  name: string
  avatarUrl: string | null
}

export interface MeetingSummary {
  id: string
  title: string
  start: string
  end: string
  allDay: boolean
  location: string | null
  status: MeetingStatus
  organizer: MeetingPerson
  isOrganizer: boolean
  myResponse: RsvpResponse
  attendeeCount: number
  going: number
  canJoin: boolean
  joinOpensAt: string
  // Booked over other plans because it couldn't wait (D45).
  urgent: boolean
  // A call that started right away, not a planned meeting (D46).
  instant: boolean
}

export interface MeetingDetail extends MeetingSummary {
  notes: string | null
  agenda: string | null
  startedAt: string | null
  endedAt: string | null
  conversationId: string | null
  joinBlockedReason: string | null
  attendees: (MeetingPerson & { response: RsvpResponse })[]
  // People from outside the company (D43). email/joined: only for the organiser.
  guests: MeetingGuest[]
}

export interface MeetingGuest {
  id: string
  name: string
  email?: string | null
  joined?: boolean
}

/** GET /guest/:token — what a guest's link shows before they join (public, D43). */
export interface GuestView {
  guestName: string
  title: string
  start: string
  end: string
  organizer: string
  company: string
  status: MeetingStatus
  canJoin: boolean
}

/** POST /meetings/:id/join: a LiveKit ticket for this person, for this room only. */
export interface MeetingTicket {
  url: string
  token: string
  room: string
  identity: string
  conversationId: string
  title: string
}

/** Pushed when a meeting you're in changes (socket `meeting:changed`); pages reload. */
export const MEETINGS_CHANGED_EVENT = 'skedula:meetings-changed'

// ─── Pimon in meetings (D44, docs/08) ────────────────────────────────────────

export type MeetingDocumentStatus = 'PROCESSING' | 'READY' | 'FAILED'

/** A file attached to a meeting for Pimon to answer from. Never shown to guests. */
export interface MeetingDocument {
  id: string
  fileName: string
  mimeType: string
  sizeBytes: number
  status: MeetingDocumentStatus
  failureReason: string | null
  pageCount: number | null
  chunkCount: number
  uploadedBy: { userId: string; name: string }
  createdAt: string
  canRemove: boolean
}

/** Where a fact in Pimon's answer came from; `n` matches the [n] in the answer. */
export interface AskSource {
  n: number
  kind: 'meeting' | 'chat' | 'document'
  // Only in team chat, where the answer can come from a call's or meeting's documents.
  meetingId?: string
  documentId?: string
  fileName?: string
  page?: number | null
  quote: string
}

/** A question to Pimon in a meeting: private (asker only) or shared (everyone in the meeting). */
export interface MeetingAsk {
  id: string
  meetingId: string
  question: string
  shared: boolean
  status: 'PENDING' | 'ANSWERED' | 'FAILED'
  answer: string | null
  sources: AskSource[]
  asker: { userId: string; name: string }
  createdAt: string
  answeredAt: string | null
}

/** Pushed when a question you can see is asked or answered (socket `meeting:ask`). */
export const MEETING_ASK_EVENT = 'skedula:meeting-ask'
