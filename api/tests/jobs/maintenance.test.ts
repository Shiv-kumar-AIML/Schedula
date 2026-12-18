import { prismaMock, resetPrismaMock } from '../prismaMock';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));
jest.mock('../../src/services/StorageService', () => ({ deleteFile: jest.fn() }));

import {
  MAINTENANCE_JOBS,
  expireApprovals,
  failStuckApprovals,
  purgeIdempotencyKeys,
  purgeInvitations,
  purgeOrphanAttachments,
  purgeSessions,
  runMaintenanceJob,
} from '../../src/jobs/maintenance';
import { deleteFile } from '../../src/services/StorageService';

const NOW = new Date('2026-12-17T10:00:00.000Z');
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);

beforeEach(() => {
  resetPrismaMock();
  jest.mocked(deleteFile).mockReset();
});

describe('approval upkeep', () => {
  it('expires only PENDING approvals past their expiry', async () => {
    prismaMock.approvalRequest.updateMany.mockResolvedValue({ count: 3 });
    expect(await expireApprovals(NOW)).toBe(3);
    expect(prismaMock.approvalRequest.updateMany).toHaveBeenCalledWith({
      where: { status: 'PENDING', expiresAt: { lt: NOW } },
      data: { status: 'EXPIRED', decidedAt: NOW },
    });
  });

  it('fails approvals stuck in EXECUTING for more than 5 minutes', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    prismaMock.approvalRequest.updateMany.mockResolvedValue({ count: 1 });
    expect(await failStuckApprovals(NOW)).toBe(1);
    const call = prismaMock.approvalRequest.updateMany.mock.calls[0][0];
    expect(call.where).toEqual({ status: 'EXECUTING', updatedAt: { lt: minutesAgo(5) } });
    expect(call.data.status).toBe('FAILED');
    expect(error).toHaveBeenCalledWith(expect.stringContaining('ALERT'));
    error.mockRestore();
  });

  it('stays quiet when nothing is stuck', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    prismaMock.approvalRequest.updateMany.mockResolvedValue({ count: 0 });
    expect(await failStuckApprovals(NOW)).toBe(0);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });
});

describe('expired rows', () => {
  it('deletes expired idempotency keys and sessions', async () => {
    prismaMock.idempotencyKey.deleteMany.mockResolvedValue({ count: 4 });
    prismaMock.userSession.deleteMany.mockResolvedValue({ count: 2 });
    expect(await purgeIdempotencyKeys(NOW)).toBe(4);
    expect(await purgeSessions(NOW)).toBe(2);
    expect(prismaMock.idempotencyKey.deleteMany).toHaveBeenCalledWith({ where: { expiresAt: { lt: NOW } } });
    expect(prismaMock.userSession.deleteMany).toHaveBeenCalledWith({ where: { expiresAt: { lt: NOW } } });
  });

  it('keeps invitations for 30 days after they are accepted, revoked or expired', async () => {
    prismaMock.invitation.deleteMany.mockResolvedValue({ count: 1 });
    await purgeInvitations(NOW);
    const cutoff = minutesAgo(30 * 24 * 60);
    expect(prismaMock.invitation.deleteMany).toHaveBeenCalledWith({
      where: { OR: [{ acceptedAt: { lt: cutoff } }, { revokedAt: { lt: cutoff } }, { expiresAt: { lt: cutoff } }] },
    });
  });
});

describe('orphan attachments', () => {
  it('removes unsent uploads older than a day, row first, then the file', async () => {
    prismaMock.messageAttachment.findMany.mockResolvedValue([
      { id: 'a1', storageKey: 'org/a1' },
      { id: 'a2', storageKey: 'org/a2' },
    ]);
    prismaMock.messageAttachment.deleteMany.mockResolvedValue({ count: 1 });
    expect(await purgeOrphanAttachments(NOW)).toBe(2);
    expect(prismaMock.messageAttachment.findMany.mock.calls[0][0].where).toEqual({ messageId: null, createdAt: { lt: minutesAgo(24 * 60) } });
    expect(prismaMock.messageAttachment.deleteMany).toHaveBeenCalledWith({ where: { id: 'a1', messageId: null } });
    expect(deleteFile).toHaveBeenCalledWith('org/a1');
    expect(deleteFile).toHaveBeenCalledWith('org/a2');
  });

  it('keeps the file of an upload attached at the last moment', async () => {
    prismaMock.messageAttachment.findMany.mockResolvedValue([{ id: 'a1', storageKey: 'org/a1' }]);
    // The guarded delete matched nothing: it got a messageId in between.
    prismaMock.messageAttachment.deleteMany.mockResolvedValue({ count: 0 });
    expect(await purgeOrphanAttachments(NOW)).toBe(0);
    expect(deleteFile).not.toHaveBeenCalled();
  });
});

describe('job registry', () => {
  it('has unique names and sane intervals', () => {
    const names = MAINTENANCE_JOBS.map((j) => j.name);
    expect(new Set(names).size).toBe(names.length);
    for (const job of MAINTENANCE_JOBS) expect(job.everyMs).toBeGreaterThanOrEqual(60_000);
  });

  it('runs a job by name and rejects unknown names', async () => {
    prismaMock.userSession.deleteMany.mockResolvedValue({ count: 0 });
    await expect(runMaintenanceJob('purge-sessions')).resolves.toBe(0);
    await expect(runMaintenanceJob('drop-everything')).rejects.toThrow('Unknown maintenance job');
  });
});
