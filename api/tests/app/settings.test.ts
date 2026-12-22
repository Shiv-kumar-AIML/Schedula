import request from 'supertest';
import { prismaMock, resetPrismaMock, activeMembership, sessionHeaders, pimonHeaders, OTHER_USER_ID, ORG_ID, USER_ID } from '../prismaMock';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));

import app from '../../src/index';
import { notify } from '../../src/services/NotificationService';
import { hashSessionToken } from '../../src/utils/sessionToken';
import { deviceLabelFrom } from '../../src/utils/deviceLabel';

// Settings (docs/17_SETTINGS.md): notification preferences, signed-in devices, company name,
// ownership transfer and closing a workspace.

const asRole = (role: string) => prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership(role));
const SESSION_ID = '66666666-6666-4666-8666-666666666666';
const OTHER_SESSION = '77777777-7777-4777-8777-777777777777';
const withRefresh = (raw = 'refresh-raw') => sessionHeaders({ Cookie: `${sessionHeaders().Cookie}; skedula_refresh_token=${raw}` });

beforeEach(() => {
  resetPrismaMock();
  prismaMock.user.findUnique.mockResolvedValue({ isActive: true });
  prismaMock.notification.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'n1', ...data }));
});

describe('notification preferences', () => {
  it('lists only the kinds this role can receive, with defaults', async () => {
    asRole('MEMBER');
    prismaMock.notificationPreference.findMany.mockResolvedValue([{ kind: 'task.comment', bell: false, popup: false }]);
    const res = await request(app).get('/api/app/notifications/preferences').set(sessionHeaders());
    expect(res.status).toBe(200);
    const kinds = res.body.preferences.map((p: { kind: string }) => p.kind);
    expect(kinds).toContain('task.assigned');
    expect(kinds).not.toContain('employee.joined');
    expect(res.body.preferences.find((p: { kind: string }) => p.kind === 'task.comment')).toMatchObject({ bell: false, popup: false });
    expect(res.body.preferences.find((p: { kind: string }) => p.kind === 'task.assigned')).toMatchObject({ bell: true, bellLocked: true });
    expect(prismaMock.notificationPreference.findMany.mock.calls[0][0].where).toEqual({ organizationId: ORG_ID, userId: USER_ID });
  });

  it('HR also sees the join notifications', async () => {
    asRole('HR');
    prismaMock.notificationPreference.findMany.mockResolvedValue([]);
    const res = await request(app).get('/api/app/notifications/preferences').set(sessionHeaders());
    expect(res.body.preferences.map((p: { kind: string }) => p.kind)).toContain('employee.joined');
  });

  it('saves a change for yourself only', async () => {
    asRole('MEMBER');
    prismaMock.notificationPreference.upsert.mockResolvedValue({});
    prismaMock.notificationPreference.findMany.mockResolvedValue([]);
    const res = await request(app).put('/api/app/notifications/preferences').set(sessionHeaders()).send({ kind: 'task.comment', popup: false });
    expect(res.status).toBe(200);
    const call = prismaMock.notificationPreference.upsert.mock.calls[0][0];
    expect(call.where.organizationId_userId_kind).toEqual({ organizationId: ORG_ID, userId: USER_ID, kind: 'task.comment' });
    expect(call.update).toEqual({ popup: false });
  });

  it('refuses turning off a notification that asks you to act, unknown kinds, and other roles’ kinds', async () => {
    asRole('MEMBER');
    const locked = await request(app).put('/api/app/notifications/preferences').set(sessionHeaders()).send({ kind: 'task.assigned', bell: false });
    expect(locked.status).toBe(400);
    const unknown = await request(app).put('/api/app/notifications/preferences').set(sessionHeaders()).send({ kind: 'nope', bell: false });
    expect(unknown.status).toBe(400);
    const hrOnly = await request(app).put('/api/app/notifications/preferences').set(sessionHeaders()).send({ kind: 'employee.joined', bell: false });
    expect(hrOnly.status).toBe(400);
    const proto = await request(app).put('/api/app/notifications/preferences').set(sessionHeaders()).send({ kind: 'constructor', bell: false });
    expect(proto.status).toBe(400);
    expect(prismaMock.notificationPreference.upsert).not.toHaveBeenCalled();
  });

  it('Pimon can read but not change them', async () => {
    asRole('MEMBER');
    const res = await request(app).put('/api/app/notifications/preferences').set(pimonHeaders()).send({ kind: 'task.comment', popup: false });
    expect(res.status).toBe(403);
  });

  it('notify() skips a kind the person turned off, but never a required one', async () => {
    prismaMock.notificationPreference.findUnique.mockResolvedValue({ bell: false });
    expect(await notify({ organizationId: ORG_ID, userId: USER_ID, kind: 'task.comment', title: 'x' })).toBeNull();
    expect(prismaMock.notification.create).not.toHaveBeenCalled();
    await notify({ organizationId: ORG_ID, userId: USER_ID, kind: 'task.assigned', title: 'y' });
    expect(prismaMock.notification.create).toHaveBeenCalledTimes(1);
  });
});

describe('signed-in devices', () => {
  it('names browsers', () => {
    expect(deviceLabelFrom('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36')).toBe('Chrome on Linux');
    expect(deviceLabelFrom('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1')).toBe('Safari on iPhone');
    expect(deviceLabelFrom(undefined)).toBeNull();
  });

  it('lists your sessions and marks this browser', async () => {
    prismaMock.userSession.findMany.mockResolvedValue([
      { id: SESSION_ID, deviceLabel: 'Chrome on Linux', createdAt: new Date(), lastSeenAt: new Date() },
      { id: OTHER_SESSION, deviceLabel: 'Safari on iPhone', createdAt: new Date(), lastSeenAt: new Date() },
    ]);
    prismaMock.userSession.findUnique.mockResolvedValue({ id: SESSION_ID, userId: USER_ID });
    const res = await request(app).get('/api/app/auth/sessions').set(withRefresh());
    expect(res.status).toBe(200);
    expect(res.body.sessions.map((s: { current: boolean }) => s.current)).toEqual([true, false]);
    expect(prismaMock.userSession.findMany.mock.calls[0][0].where.userId).toBe(USER_ID);
    expect(prismaMock.userSession.findUnique.mock.calls[0][0].where).toEqual({ tokenHash: hashSessionToken('refresh-raw') });
  });

  it('signs out another device of yours, never someone else’s and not this one', async () => {
    prismaMock.userSession.findUnique.mockResolvedValue({ id: SESSION_ID, userId: USER_ID });
    prismaMock.userSession.deleteMany.mockResolvedValue({ count: 1 });
    const ok = await request(app).delete(`/api/app/auth/sessions/${OTHER_SESSION}`).set(withRefresh());
    expect(ok.status).toBe(200);
    expect(prismaMock.userSession.deleteMany.mock.calls[0][0].where).toEqual({ id: OTHER_SESSION, userId: USER_ID });

    const self = await request(app).delete(`/api/app/auth/sessions/${SESSION_ID}`).set(withRefresh());
    expect(self.status).toBe(400);

    prismaMock.userSession.deleteMany.mockResolvedValue({ count: 0 });
    const foreign = await request(app).delete(`/api/app/auth/sessions/${OTHER_SESSION}`).set(withRefresh());
    expect(foreign.status).toBe(404);
  });

  it('signs out everywhere else', async () => {
    prismaMock.userSession.findUnique.mockResolvedValue({ id: SESSION_ID, userId: USER_ID });
    prismaMock.userSession.deleteMany.mockResolvedValue({ count: 2 });
    const res = await request(app).post('/api/app/auth/sessions/sign-out-others').set(withRefresh());
    expect(res.body.signedOut).toBe(2);
    expect(prismaMock.userSession.deleteMany.mock.calls[0][0].where).toEqual({ userId: USER_ID, id: { not: SESSION_ID } });
  });

  it('the internal key can’t see devices', async () => {
    const res = await request(app).get('/api/app/auth/sessions').set(pimonHeaders());
    expect(res.status).toBe(401);
  });
});

describe('company settings', () => {
  it('HR renames the company; an email isn’t a name', async () => {
    asRole('HR');
    prismaMock.organization.update.mockResolvedValue({ name: 'Shiva Roots' });
    const ok = await request(app).patch('/api/app/company/settings').set(sessionHeaders()).send({ name: 'Shiva Roots' });
    expect(ok.status).toBe(200);
    expect(prismaMock.organization.update.mock.calls[0][0]).toMatchObject({ where: { id: ORG_ID }, data: { name: 'Shiva Roots' } });
    const bad = await request(app).patch('/api/app/company/settings').set(sessionHeaders()).send({ name: 'ashiq@shiva-roots.com' });
    expect(bad.status).toBe(400);
  });

  it('a member can’t change them', async () => {
    asRole('MEMBER');
    const res = await request(app).patch('/api/app/company/settings').set(sessionHeaders()).send({ name: 'Mine Now' });
    expect(res.status).toBe(403);
  });
});

describe('ownership and closing', () => {
  it('the owner hands the workspace over and becomes an admin', async () => {
    asRole('OWNER');
    prismaMock.organizationMembership.findFirst.mockResolvedValue({ id: 'm2', role: 'ADMIN' });
    prismaMock.organizationMembership.update.mockResolvedValue({});
    const res = await request(app).post('/api/app/organization/transfer-ownership').set(sessionHeaders()).send({ userId: OTHER_USER_ID });
    expect(res.status).toBe(200);
    expect(prismaMock.organizationMembership.findFirst.mock.calls[0][0].where).toMatchObject({ organizationId: ORG_ID, userId: OTHER_USER_ID, isActive: true });
    const updates = prismaMock.organizationMembership.update.mock.calls.map((c: [{ data: { role: string } }]) => c[0].data.role);
    expect(updates).toEqual(['OWNER', 'ADMIN']);
  });

  it('only the owner can, and not to someone outside the workspace', async () => {
    asRole('ADMIN');
    const admin = await request(app).post('/api/app/organization/transfer-ownership').set(sessionHeaders()).send({ userId: OTHER_USER_ID });
    expect(admin.status).toBe(403);
    asRole('OWNER');
    prismaMock.organizationMembership.findFirst.mockResolvedValue(null);
    const outsider = await request(app).post('/api/app/organization/transfer-ownership').set(sessionHeaders()).send({ userId: OTHER_USER_ID });
    expect(outsider.status).toBe(404);
  });

  it('closing needs the name typed, and keeps the data', async () => {
    asRole('OWNER');
    prismaMock.organization.findUnique.mockResolvedValue({ name: 'Shiva Roots' });
    const wrong = await request(app).post('/api/app/organization/close').set(sessionHeaders()).send({ confirmName: 'Shiva' });
    expect(wrong.status).toBe(400);
    expect(prismaMock.organization.update).not.toHaveBeenCalled();

    prismaMock.organization.update.mockResolvedValue({});
    prismaMock.organizationMembership.findFirst.mockResolvedValue(null);
    prismaMock.userSession.findUnique.mockResolvedValue(null);
    prismaMock.userSession.create.mockResolvedValue({});
    const ok = await request(app).post('/api/app/organization/close').set(sessionHeaders()).send({ confirmName: 'shiva roots' });
    expect(ok.status).toBe(200);
    expect(ok.body.organizationId).toBeNull();
    expect(prismaMock.organization.update.mock.calls[0][0]).toEqual({ where: { id: ORG_ID }, data: { isActive: false, autoJoinEnabled: false } });
    expect(prismaMock.organization.delete).not.toHaveBeenCalled();
  });

  it('an admin can’t close the workspace', async () => {
    asRole('ADMIN');
    const res = await request(app).post('/api/app/organization/close').set(sessionHeaders()).send({ confirmName: 'Shiva Roots' });
    expect(res.status).toBe(403);
  });
});
