# 04 · Data model

`api/prisma/schema.prisma` is the source of truth. This page explains it and lists the planned
additions. The rules are in [CLAUDE.md](../CLAUDE.md#database-rules):
- every change is a migration;
- every table has `createdAt`/`updatedAt`;
- organization-owned tables have `organizationId` and an index that starts with it.

## Built today

| Table | Purpose | Notes |
|---|---|---|
| `Organization` | A workspace (e.g. Mind Roots) | `slug`, `timezone`, `isActive`, `emailDomain` (only this company domain can join; null = legacy), `autoJoinDomain`/`autoJoinEnabled` |
| `User` | A person | `passwordHash` is nullable: only dev password users have one. `avatarUrl` comes from Google |
| `OrganizationMembership` | User ↔ workspace, with `role` (OWNER, ADMIN, MANAGER, MEMBER) | Re-checked on **every** request |
| `Team`, `TeamMembership` | Groups inside a workspace, with role LEAD or MEMBER | Used to resolve "my team" |
| `UserSession` | Refresh-token sessions | Only the sha256 of the token is stored. `organizationId` is null while onboarding |
| `ConnectedAccount` | Google/Microsoft account per user, tokens AES-256-GCM encrypted | Built in Phase 1 |
| `Invitation` | Email (single-use) or link (7-day) invites, token hash only | Built in Phase 1 |
| `IdempotencyKey` | Replays a write retried by Pimon | 10-minute TTL |
| `AuditEvent` | Who did what, `source` = manual or pimon | |
| `ai_conversations`, `ai_messages` | Pimon chat history | The only tables ai-service touches |
| `Conversation` | Team chat: a team channel (`teamId`), a direct message (`directKey` = the two user ids, sorted) or a group (`title`) | Denormalized `lastMessage*` for the list. See [14](14_TEAM_CHAT.md) |
| `ConversationMember` | DIRECT/GROUP: who's in it (`leftAt` when they leave). TEAM: only read state | `lastReadAt` drives unread counts and "Seen" |
| `Message` | A chat message | `replyToId`, `editedAt`, soft delete (`deletedAt`) |
| `MessageAttachment` | A file shared in chat | Pending until sent (`messageId` null). `mimeType` detected from the bytes. File on disk/S3 via `storageKey` |
| `MessageReaction` | One emoji from one person on one message | Unique per (message, user, emoji) |
| `CalendarEntry` | Something added on Skedula's own calendar: `kind` MEETING (with colleagues) or BUSY (time you block for yourself). `startAt`/`endAt` instants; all-day also keeps floating `startDate`/`endDate` (end exclusive) | Counts as busy for the scheduler. A BUSY title is private to its creator. Only the creator edits/removes (D28) |
| `CalendarEntryAttendee` | Who is invited to a Skedula meeting | Unique per (entry, user). Workspace members only |
| `ApprovalRequest` | A change Pimon proposed: `action`, exact `payload` + `payloadHash`, code-written `summary`/`details`, `status` (PENDING, EXECUTING, APPROVED, REJECTED, EXPIRED, FAILED), `expiresAt` (15 min), `resultEntityId`/`resultText` | Only the requester confirms, from the app. Indexed by (organization, requester, conversation) |
| `UserPreference` | A person's working hours in one workspace: `workDays` (0 = Sunday), `workStart`/`workEnd` "HH:MM" | Unique per (organization, user). No row = 09:00–18:00 Mon–Fri. Timezone stays on `User.timezone` (fallback: the workspace's) |

## HR (company management)

Employees, the org tree, joining links, tasks, leave, policies, holidays and notifications are
designed in [15_HR_DATA_MODEL.md](15_HR_DATA_MODEL.md) (D33). The tables are built; the API
and screens come step by step.

## Planned additions

### Identity and workspace

```prisma
model ConnectedAccount {        // one per Google/Microsoft account a user signed in with
  id                String   @id @default(uuid())
  userId            String
  provider          Provider // GOOGLE | MICROSOFT
  providerAccountId String   // the provider's stable user id ("sub" / Entra object id)
  email             String
  scopes            String[]
  accessTokenEnc    String   // AES-256-GCM, key from TOKEN_ENCRYPTION_KEY
  refreshTokenEnc   String?
  expiresAt         DateTime?
  calendarConnected Boolean  @default(false)
  status            String   @default("active") // active | revoked | error
  @@unique([provider, providerAccountId])
  @@index([userId])
}

model Invitation {              // invite by email or shareable link
  id, organizationId, email?, role, tokenHash @unique, invitedById, expiresAt, acceptedAt?
  @@index([organizationId])
}

model OrganizationSettings {    // 1:1 with Organization
  organizationId @id, autoJoinDomain String?, autoJoinEnabled Boolean @default(false),
  defaultDocVisibility DocVisibility @default(TEAM_ONLY), defaultWorkingHours Json
}

// UserPreference is built (see above). Still planned on it: defaultMeetingMinutes Int @default(30)
```

### Meetings

```prisma
model Meeting {
  id                String   @id @default(uuid())
  organizationId    String
  organizerId       String
  title             String
  agenda            String?
  startsAt          DateTime            // UTC
  endsAt            DateTime
  timezone          String              // organiser's zone, for display
  status            MeetingStatus       // SCHEDULED | LIVE | ENDED | CANCELLED
  provider          Provider            // whose calendar holds the event
  providerEventId   String?
  roomName          String @unique      // LiveKit room
  idempotencyKey    String @unique      // prevents duplicate bookings
  @@index([organizationId, startsAt])
}

model MeetingAttendee {
  id, meetingId, userId?, email, name?,
  kind      AttendeeKind  // MEMBER | GUEST
  rsvp      String        // needsAction | accepted | declined | tentative
  @@unique([meetingId, email])
}

model MeetingGuestToken {       // the guest join link
  id, meetingId, attendeeId, tokenHash @unique, expiresAt
}
```

### Documents

```prisma
model MeetingDocument {
  id, organizationId, meetingId, uploadedById,
  fileName, mimeType, sizeBytes, storageKey,
  visibility  DocVisibility   // TEAM_ONLY | ALL_ATTENDEES
  status      String          // uploaded | indexing | ready | failed
  deleteAfter DateTime?       // retention, e.g. resumes
  @@index([organizationId, meetingId])
}

model DocumentChunk {           // written by ai-service's indexer through an api endpoint
  id, documentId, ordinal Int, page Int?, content String,
  embedding Unsupported("vector")   // dimensions fixed once the Phase 4 embedding model is chosen
  @@index([documentId])
}
```

### Meeting chat and approvals

```prisma
model MeetingMessage {
  id, meetingId, organizationId,
  authorKind   String     // member | guest | pimon
  authorId     String?
  visibility   String     // shared | private
  privateToId  String?    // for private: the person this thread belongs to
  replyToId    String?    // Pimon's answer → the question
  content      String
  status       String     // sent | queued | answering | done | failed
  sources      Json?      // [{documentId, fileName, page}]
  @@index([meetingId, createdAt])
}

model ApprovalRequest {         // Pimon's "Send invites?" card
  id, organizationId, requestedById, conversationId?,
  action       String     // create_meeting | reschedule_meeting | cancel_meeting | attach_document
  payload      Json       // the exact operation; any change needs a new approval
  payloadHash  String
  status       String     // pending | approved | rejected | expired | executed | failed
  expiresAt    DateTime
  decidedAt    DateTime?, resultRef String?
  @@index([organizationId, requestedById, status])
}
```

## Relationships at a glance

```
Organization ─┬─< OrganizationMembership >── User ──< ConnectedAccount
              ├─< Team ──< TeamMembership >── User
              ├─< Invitation
              └─< Meeting ─┬─< MeetingAttendee (member or guest) ──< MeetingGuestToken
                           ├─< MeetingDocument ──< DocumentChunk
                           └─< MeetingMessage
```

## Changes to existing tables

| Table | Change | When |
|---|---|---|
| `User.passwordHash` | Drop (OAuth-only sign-in) | Phase 1 |
| `ai_conversations` | Add `meeting_id` (nullable) and `kind` (`assistant` / `meeting_private`) | Phase 5 |
