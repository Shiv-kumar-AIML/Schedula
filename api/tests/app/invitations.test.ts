import request from 'supertest';
import { prismaMock, resetPrismaMock, activeMembership, sessionHeaders, ORG_ID, USER_ID } from '../prismaMock';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../prismaMock').prismaMock }));

import app from '../../src/index';
import { signAccessToken } from '../../src/utils/sessionToken';

const TOKEN = 'b'.repeat(43);
const browser = (req: request.Test, org: string | null = null) =>
  req.set('Cookie', `skedula_access_token=${signAccessToken({ sub: USER_ID, org })}; XSRF-TOKEN=t`).set('X-XSRF-TOKEN', 't');

const invitation = (over: Record<string, unknown> = {}) => ({
  id: '66666666-6666-4666-8666-666666666666', email: null, role: 'MEMBER', organizationId: ORG_ID, invitedById: USER_ID,
  revokedAt: null, acceptedAt: null, expiresAt: new Date(Date.now() + 86_400_000),
  organization: { id: ORG_ID, name: 'Mind Roots', isActive: true }, ...over,
});

beforeEach(() => resetPrismaMock());

describe('POST /api/app/invitations', () => {
  it('lets an admin create a link invite and returns its URL once', async () => {
    prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership('ADMIN'));
    prismaMock.invitation.create.mockImplementation(({ data }) => ({ id: 'i1', email: data.email, role: data.role, expiresAt: data.expiresAt, createdAt: new Date() }));

    const res = await request(app).post('/api/app/invitations').set(sessionHeaders()).send({});
    expect(res.status).toBe(201);
    expect(res.body.url).toMatch(/^http:\/\/web\.test\/invite\/[A-Za-z0-9_-]{43}$/);
    // Only the hash is stored.
    const stored = prismaMock.invitation.create.mock.calls[0][0].data.tokenHash;
    expect(res.body.url).not.toContain(stored);
  });

  it('refuses members', async () => {
    prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership('MEMBER'));
    const res = await request(app).post('/api/app/invitations').set(sessionHeaders()).send({});
    expect(res.status).toBe(403);
  });

  it('only lets the owner invite admins', async () => {
    prismaMock.organizationMembership.findUnique.mockResolvedValue(activeMembership('ADMIN'));
    const res = await request(app).post('/api/app/invitations').set(sessionHeaders()).send({ role: 'ADMIN' });
    expect(res.status).toBe(403);
  });
});

describe('GET /api/app/invitations/preview/:token', () => {
  it('shows the workspace for a valid link', async () => {
    prismaMock.invitation.findUnique.mockResolvedValue(invitation());
    prismaMock.user.findUnique.mockResolvedValue({ firstName: 'Shiv', lastName: 'Kumar' });
    const res = await request(app).get(`/api/app/invitations/preview/${TOKEN}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ organizationName: 'Mind Roots', invitedBy: 'Shiv Kumar', role: 'MEMBER' });
  });

  it('says an expired invite has expired', async () => {
    prismaMock.invitation.findUnique.mockResolvedValue(invitation({ expiresAt: new Date(Date.now() - 1000) }));
    const res = await request(app).get(`/api/app/invitations/preview/${TOKEN}`);
    expect(res.status).toBe(410);
  });

  it('treats a revoked invite as not valid', async () => {
    prismaMock.invitation.findUnique.mockResolvedValue(invitation({ revokedAt: new Date() }));
    const res = await request(app).get(`/api/app/invitations/preview/${TOKEN}`);
    expect(res.status).toBe(404);
  });
});

describe('POST /api/app/invitations/accept', () => {
  it('refuses an email invite meant for someone else', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ id: USER_ID, email: 'raj@mindroots.com', isActive: true });
    prismaMock.invitation.findUnique.mockResolvedValue(invitation({ email: 'suraj@mindroots.com' }));
    const res = await browser(request(app).post('/api/app/invitations/accept')).send({ token: TOKEN });
    expect(res.status).toBe(403);
    expect(prismaMock.organizationMembership.create).not.toHaveBeenCalled();
  });

  it('joins from onboarding and switches the session to the workspace', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ id: USER_ID, email: 'raj@mindroots.com', isActive: true });
    prismaMock.invitation.findUnique.mockResolvedValue(invitation());
    prismaMock.organizationMembership.findUnique.mockResolvedValue(null);
    const res = await browser(request(app).post('/api/app/invitations/accept')).send({ token: TOKEN });
    expect(res.status).toBe(200);
    expect(res.body.organizationId).toBe(ORG_ID);
    expect(prismaMock.organizationMembership.create).toHaveBeenCalled();
    expect(String(res.headers['set-cookie'])).toContain('skedula_access_token=');
  });
});
