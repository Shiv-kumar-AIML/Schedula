import { prisma } from '../lib/prisma';
import { deleteFile } from '../services/StorageService';
import { sendWorkAnniversaries } from '../services/AnniversaryService';
import { failStuckDocuments } from '../services/MeetingDocumentService';
import { failStuckAsks } from '../services/MeetingAskService';
import { closeEmptyMeetings } from '../services/MeetingService';
import { failStuckPimonReplies } from '../services/PimonChatService';

// Database upkeep (docs/00_BLUEPRINT.md §8.2). Each job is idempotent: running it twice, or on
// two instances at once, gives the same result as running it once. Each returns how many rows
// it touched, for the log.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const STUCK_APPROVAL_MS = 5 * MINUTE;
export const INVITATION_KEEP_MS = 30 * DAY;
export const ORPHAN_ATTACHMENT_MS = DAY;
const ORPHAN_BATCH = 500;

/** PENDING approvals past their expiry → EXPIRED (reads already show them as expired). */
export const expireApprovals = async (now = new Date()) =>
  (await prisma.approvalRequest.updateMany({
    where: { status: 'PENDING', expiresAt: { lt: now } },
    data: { status: 'EXPIRED', decidedAt: now },
  })).count;

/**
 * EXECUTING for over 5 minutes = the process died mid-run. Mark FAILED so the card stops
 * spinning; the person can ask Pimon again. Logged loudly — it should never happen.
 */
export const failStuckApprovals = async (now = new Date()) => {
  const { count } = await prisma.approvalRequest.updateMany({
    where: { status: 'EXECUTING', updatedAt: { lt: new Date(now.getTime() - STUCK_APPROVAL_MS) } },
    data: { status: 'FAILED', decidedAt: now, resultText: 'It did not finish in time. Nothing may have been saved; check and ask again.' },
  });
  if (count > 0) console.error(`[maintenance] ALERT: ${count} approval(s) stuck in EXECUTING were marked FAILED`);
  return count;
};

/** Replay records are only needed until they expire. */
export const purgeIdempotencyKeys = async (now = new Date()) =>
  (await prisma.idempotencyKey.deleteMany({ where: { expiresAt: { lt: now } } })).count;

/** Refresh-token sessions past expiry can never be used again. */
export const purgeSessions = async (now = new Date()) =>
  (await prisma.userSession.deleteMany({ where: { expiresAt: { lt: now } } })).count;

/** Invitations that were accepted, revoked or expired more than 30 days ago. */
export const purgeInvitations = async (now = new Date()) => {
  const cutoff = new Date(now.getTime() - INVITATION_KEEP_MS);
  return (await prisma.invitation.deleteMany({
    where: { OR: [{ acceptedAt: { lt: cutoff } }, { revokedAt: { lt: cutoff } }, { expiresAt: { lt: cutoff } }] },
  })).count;
};

/**
 * Files uploaded but never sent (messageId still null after 24 h). The row is deleted first,
 * guarded by messageId: null, so a file attached at the last moment is never removed; the
 * file goes only once its row is gone.
 */
export const purgeOrphanAttachments = async (now = new Date()) => {
  const orphans = await prisma.messageAttachment.findMany({
    where: { messageId: null, createdAt: { lt: new Date(now.getTime() - ORPHAN_ATTACHMENT_MS) } },
    select: { id: true, storageKey: true },
    take: ORPHAN_BATCH,
  });
  let removed = 0;
  for (const orphan of orphans) {
    const { count } = await prisma.messageAttachment.deleteMany({ where: { id: orphan.id, messageId: null } });
    if (count !== 1) continue;
    removed += 1;
    try {
      await deleteFile(orphan.storageKey);
    } catch (error) {
      console.error(`[maintenance] could not delete file ${orphan.id}:`, error);
    }
  }
  return removed;
};

export interface MaintenanceJob {
  name: string;
  everyMs: number;
  run: (now?: Date) => Promise<number>;
}

// Calendar tokens are refreshed on use (services/calendar/tokens.ts, locked across instances),
// so no background refresh job is needed until something reads calendars without a request.
export const MAINTENANCE_JOBS: MaintenanceJob[] = [
  { name: 'expire-approvals', everyMs: MINUTE, run: expireApprovals },
  { name: 'fail-stuck-approvals', everyMs: 5 * MINUTE, run: failStuckApprovals },
  { name: 'purge-idempotency-keys', everyMs: HOUR, run: purgeIdempotencyKeys },
  { name: 'purge-orphan-attachments', everyMs: HOUR, run: purgeOrphanAttachments },
  // Meeting documents and questions to Pimon stuck after an API restart (D44).
  { name: 'fail-stuck-meeting-work', everyMs: 5 * MINUTE, run: async () => (await failStuckDocuments()) + (await failStuckAsks()) },
  // Calls nobody joined, and meetings left LIVE by a missed webhook (D46).
  { name: 'close-empty-meetings', everyMs: 5 * MINUTE, run: closeEmptyMeetings },
  // "@Pimon" replies in chat stuck after an API restart (D47).
  { name: 'fail-stuck-pimon-replies', everyMs: 5 * MINUTE, run: failStuckPimonReplies },
  { name: 'purge-sessions', everyMs: DAY, run: purgeSessions },
  { name: 'purge-invitations', everyMs: DAY, run: purgeInvitations },
  // Hourly so each company gets it soon after its own midnight; dedupeKey keeps it to one a year.
  { name: 'work-anniversaries', everyMs: HOUR, run: sendWorkAnniversaries },
];

/** Run one job by name, logging what it did. Throws for an unknown name (BullMQ retries). */
export const runMaintenanceJob = async (name: string) => {
  const job = MAINTENANCE_JOBS.find((j) => j.name === name);
  if (!job) throw new Error(`Unknown maintenance job: ${name}`);
  const started = Date.now();
  const count = await job.run();
  if (count > 0) console.log(`[maintenance] ${name}: ${count} row(s) in ${Date.now() - started} ms`);
  return count;
};
